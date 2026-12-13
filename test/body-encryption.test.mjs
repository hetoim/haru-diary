import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBodyCipher, entryContext } from '../src/body-crypto.mjs';
import { openStore } from '../src/store.mjs';
import { prepareBodyKey } from '../scripts/body-key.mjs';

test('AES-GCM uses a fresh nonce and rejects changed ciphertext, context, and key', () => {
  const key = randomBytes(32);
  const cipher = createBodyCipher(key);
  const context = entryContext('issuer', 'first-user', '2026-12-10');
  const plaintext = '한글 일기와 줄바꿈\n\n두 번째 문단';
  const first = cipher.seal(plaintext, context);
  const second = cipher.seal(plaintext, context);
  assert.notEqual(first.split('.')[1], second.split('.')[1]);
  assert.equal(cipher.open(first, context), plaintext);
  assert.equal(cipher.open(second, context), plaintext);

  const parts = first.split('.');
  const ciphertext = Buffer.from(parts[3], 'base64url');
  ciphertext[0] ^= 1;
  parts[3] = ciphertext.toString('base64url');
  assert.throws(() => cipher.open(parts.join('.'), context));
  assert.throws(() => cipher.open(first, entryContext('issuer', 'second-user', '2026-12-10')));
  assert.throws(() => cipher.open(first, entryContext('issuer', 'first-user', '2026-12-11')));
  assert.throws(() => cipher.open(first, entryContext('issuer', 'first-user', '2026-12-10', 'title')));
  assert.throws(() => createBodyCipher(randomBytes(32)).open(first, context));
});

test('legacy entries migrate, the shared store encrypts edits, and a missing key is never replaced', t => {
  const directory = mkdtempSync(join(tmpdir(), 'haru-body-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'diary.sqlite');
  const keyFile = join(directory, 'diary-body.key');
  const issuer = 'http://localhost:8080/realms/haru-diary';
  const owner = { issuer, subject: 'legacy-user' };
  const date = '2026-12-10';
  const title = '과제용 기존 일기';
  const original = '기존 본문 마이그레이션 확인용 문자열.\n'.repeat(40).trim();
  const saved = '수정 본문 암호화 확인용 문자열.';

  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE entries (
      issuer TEXT NOT NULL, subject TEXT NOT NULL, date TEXT NOT NULL, title TEXT NOT NULL,
      body TEXT NOT NULL, PRIMARY KEY (issuer, subject, date)
    ) STRICT
  `);
  legacy.prepare('INSERT INTO entries VALUES (?, ?, ?, ?, ?)').run(issuer, owner.subject, date, title, original);
  legacy.close();
  assert.ok(readFileSync(filename).includes(Buffer.from(original.slice(0, 42))));

  const key = prepareBodyKey(keyFile, filename);
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  assert.deepEqual(prepareBodyKey(keyFile, filename), key);
  const write = openStore(filename, key);
  const archive = openStore(filename, key);
  try {
    assert.deepEqual(archive.entry(owner, date), { title, body: original, updatedAt: null });
    assert.equal(archive.entry({ issuer, subject: 'another-user' }, date), undefined);
    assert.ok(!readFileSync(filename).includes(Buffer.from(original.slice(0, 42))));

    const token = write.startSession('write', { iss: issuer, sub: owner.subject, sid: 'test' }, 'test-only');
    assert.equal(write.save('write', token, write.getSession('write', token).csrf, date, { title, body: saved }), 200);
    const updated = archive.entry(owner, date);
    assert.equal(updated.title, title);
    assert.equal(updated.body, saved);
    assert.ok(Number.isInteger(updated.updatedAt) && updated.updatedAt > 0);
    assert.deepEqual([...archive.dates(owner, '2026-12')], [date]);
    const reader = new DatabaseSync(filename, { readOnly: true });
    try {
      const row = reader.prepare('SELECT title_ciphertext, body_ciphertext FROM entries').get();
      assert.match(row.title_ciphertext, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
      assert.match(row.body_ciphertext, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
      assert.ok(!readFileSync(filename).includes(Buffer.from(title)));
      assert.ok(!readFileSync(filename + '-wal').includes(Buffer.from(title)));
      assert.ok(!readFileSync(filename + '-wal').includes(Buffer.from(saved)));
    } finally {
      reader.close();
    }
  } finally {
    archive.close();
    write.close();
  }
  assert.throws(() => openStore(filename, randomBytes(32)), /암호화 키/);
  unlinkSync(keyFile);
  assert.throws(() => prepareBodyKey(keyFile, filename), /키 파일이 없습니다/);
  assert.ok(!existsSync(keyFile));
});

test('the body-only schema encrypts existing titles without resealing bodies', t => {
  const directory = mkdtempSync(join(tmpdir(), 'haru-title-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'diary.sqlite');
  const key = randomBytes(32);
  const cipher = createBodyCipher(key);
  const owner = { issuer: 'issuer', subject: 'existing-account' };
  const date = '2026-12-10';
  const title = '두 번째 마이그레이션 확인용 제목';
  const body = '이전 버전에서 이미 암호화한 본문';
  const sealed = cipher.seal(body, entryContext(owner.issuer, owner.subject, date));
  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    CREATE TABLE entries (
      issuer TEXT NOT NULL, subject TEXT NOT NULL, date TEXT NOT NULL, title TEXT NOT NULL,
      body_ciphertext TEXT NOT NULL, PRIMARY KEY (issuer, subject, date)
    ) STRICT;
    CREATE TABLE diary_encryption (
      id INTEGER PRIMARY KEY, key_check TEXT NOT NULL, cleanup_pending INTEGER NOT NULL
    ) STRICT;
  `);
  legacy.prepare('INSERT INTO entries VALUES (?, ?, ?, ?, ?)').run(owner.issuer, owner.subject, date, title, sealed);
  legacy.prepare('INSERT INTO diary_encryption VALUES (1, ?, 0)')
    .run(cipher.seal('haru-diary encryption key check', ['key-check']));
  legacy.close();
  const store = openStore(filename, key);
  try {
    assert.deepEqual(store.entry(owner, date), { title, body, updatedAt: null });
    const inspection = new DatabaseSync(filename, { readOnly: true });
    try {
      const row = inspection.prepare('SELECT title_ciphertext, body_ciphertext FROM entries').get();
      assert.match(row.title_ciphertext, /^v1\./);
      assert.equal(row.body_ciphertext, sealed);
    } finally {
      inspection.close();
    }
    assert.ok(!readFileSync(filename).includes(Buffer.from(title)));
  } finally {
    store.close();
  }
});
