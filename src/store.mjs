import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBodyCipher, entryContext } from './body-crypto.mjs';

export const randomToken = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
export const matchesToken = (actual, expected) =>
  typeof actual === 'string' && timingSafeEqual(Buffer.from(hash(actual)), Buffer.from(hash(expected)));

export const SESSION_SECONDS = 8 * 60 * 60;
export const LOGIN_SECONDS = 5 * 60;

export function openStore(filename, key) {
  const cipher = createBodyCipher(key);
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  try {
    return initializeStore(db, filename, cipher);
  } catch (error) {
    db.close();
    throw error;
  }
}

function initializeStore(db, filename, cipher) {
  db.exec('PRAGMA busy_timeout = 5000');
  if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal' && filename !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS entries (
      issuer TEXT NOT NULL,
      subject TEXT NOT NULL,
      date TEXT NOT NULL,
      title_ciphertext TEXT NOT NULL,
      body_ciphertext TEXT NOT NULL,
      updated_at INTEGER,
      PRIMARY KEY (issuer, subject, date)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS diary_encryption (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      key_check TEXT NOT NULL,
      cleanup_pending INTEGER NOT NULL CHECK (cleanup_pending IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS login_attempts (
      state TEXT PRIMARY KEY,
      app TEXT NOT NULL,
      browser_hash TEXT NOT NULL,
      verifier TEXT NOT NULL,
      nonce TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      app TEXT NOT NULL,
      issuer TEXT NOT NULL,
      sid TEXT NOT NULL,
      subject TEXT NOT NULL,
      display_name TEXT NOT NULL,
      csrf TEXT NOT NULL,
      id_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_by_sid ON sessions (issuer, sid);
    CREATE TABLE IF NOT EXISTS revoked_sessions (
      issuer TEXT NOT NULL,
      sid TEXT NOT NULL,
      PRIMARY KEY (issuer, sid)
    ) STRICT;
  `);

  const keyContext = ['key-check'];
  const keyCheckText = 'haru-diary encryption key check';
  const cleanupPending = transaction(() => {
    const marker = db.prepare('SELECT key_check, cleanup_pending FROM diary_encryption WHERE id = 1').get();
    if (marker) {
      let check;
      try {
        check = cipher.open(marker.key_check, keyContext);
      } catch {
        throw new Error('암호화 키가 이 일기 데이터베이스와 일치하지 않습니다.');
      }
      if (check !== keyCheckText) throw new Error('암호화 키를 확인할 수 없습니다.');
    }

    const columns = new Set(db.prepare('PRAGMA table_info(entries)').all().map(column => column.name));
    const legacyBody = columns.has('body');
    const legacyTitle = columns.has('title');
    if (!marker && !legacyBody && db.prepare('SELECT 1 FROM entries LIMIT 1').get()) {
      throw new Error('기존 일기의 암호화 설정이 없습니다.');
    }
    if (!columns.has('updated_at')) db.exec('ALTER TABLE entries ADD COLUMN updated_at INTEGER');

    if (legacyTitle || legacyBody) {
      db.exec('PRAGMA secure_delete = ON');
      if (legacyTitle) db.exec('ALTER TABLE entries RENAME COLUMN title TO title_ciphertext');
      if (legacyBody) db.exec('ALTER TABLE entries RENAME COLUMN body TO body_ciphertext');
      const rows = db.prepare('SELECT issuer, subject, date, title_ciphertext, body_ciphertext FROM entries').all();
      const update = db.prepare(`
        UPDATE entries SET title_ciphertext = ?, body_ciphertext = ? WHERE issuer = ? AND subject = ? AND date = ?
      `);
      for (const row of rows) {
        const { issuer, subject, date } = row;
        const title = legacyTitle
          ? cipher.seal(row.title_ciphertext, entryContext(issuer, subject, date, 'title'))
          : row.title_ciphertext;
        const body = legacyBody
          ? cipher.seal(row.body_ciphertext, entryContext(issuer, subject, date))
          : row.body_ciphertext;
        update.run(title, body, issuer, subject, date);
      }
    }
    const pending = Number(Boolean(legacyTitle || legacyBody || marker?.cleanup_pending));
    if (marker) {
      if (pending !== marker.cleanup_pending) db.prepare('UPDATE diary_encryption SET cleanup_pending = 1 WHERE id = 1').run();
    } else {
      db.prepare('INSERT INTO diary_encryption VALUES (1, ?, ?)').run(cipher.seal(keyCheckText, keyContext), pending);
    }
    return pending;
  });

  if (cleanupPending) {
    // Repack pages and truncate the WAL before opening either app on a migrated database.
    db.exec('VACUUM');
    if (filename !== ':memory:' && db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy !== 0) {
      throw new Error('일기 마이그레이션 정리가 끝나지 않았습니다. 다른 앱 연결을 닫고 다시 실행해 주세요.');
    }
    db.prepare('UPDATE diary_encryption SET cleanup_pending = 0 WHERE id = 1').run();
  }

  const findSession = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND app = ? AND expires_at > ?');
  const getSession = (app, token) => token ? findSession.get(hash(token), app, Date.now()) : undefined;
  const revoked = db.prepare('SELECT 1 FROM revoked_sessions WHERE issuer = ? AND sid = ?');
  const addSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const revokeSession = db.prepare('INSERT OR IGNORE INTO revoked_sessions VALUES (?, ?)');
  const deleteSessions = db.prepare('DELETE FROM sessions WHERE issuer = ? AND sid = ?');
  const saveEntry = db.prepare(`
    INSERT INTO entries (issuer, subject, date, title_ciphertext, body_ciphertext, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (issuer, subject, date) DO UPDATE SET
      title_ciphertext = excluded.title_ciphertext, body_ciphertext = excluded.body_ciphertext, updated_at = excluded.updated_at
  `);
  const readEntry = db.prepare('SELECT title_ciphertext, body_ciphertext, updated_at FROM entries WHERE issuer = ? AND subject = ? AND date = ?');
  const datesInMonth = db.prepare(`
    SELECT date FROM entries
    WHERE issuer = ? AND subject = ? AND date >= ? AND date <= ?
    ORDER BY date
  `);
  const createAttempt = db.prepare('INSERT INTO login_attempts VALUES (?, ?, ?, ?, ?, ?)');
  const takeAttempt = db.prepare(`
    DELETE FROM login_attempts WHERE state = ? AND app = ? AND browser_hash = ? AND expires_at > ?
    RETURNING verifier, nonce
  `);
  const clearExpiredAttempts = db.prepare('DELETE FROM login_attempts WHERE expires_at <= ?');
  const clearExpiredSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    rememberLogin(app, state, browserKey, verifier, nonce) {
      const now = Date.now();
      clearExpiredAttempts.run(now);
      createAttempt.run(state, app, hash(browserKey), verifier, nonce, now + LOGIN_SECONDS * 1000);
    },
    takeLogin(app, state, browserKey) {
      return takeAttempt.get(state, app, hash(browserKey), Date.now());
    },
    startSession(app, claims, idToken) {
      return transaction(() => {
        if (revoked.get(claims.iss, claims.sid)) return null;
        const now = Date.now();
        clearExpiredSessions.run(now);
        const token = randomToken();
        addSession.run(hash(token), app, claims.iss, claims.sid, claims.sub,
          claims.given_name || claims.preferred_username || '일기 사용자', randomToken(),
          idToken, now + SESSION_SECONDS * 1000);
        return token;
      });
    },
    getSession,
    endSession(session) {
      transaction(() => {
        revokeSession.run(session.issuer, session.sid);
        deleteSessions.run(session.issuer, session.sid);
      });
    },
    entry(session, date) {
      const { issuer, subject } = session;
      const row = readEntry.get(issuer, subject, date);
      if (!row) return undefined;
      return {
        title: cipher.open(row.title_ciphertext, entryContext(issuer, subject, date, 'title')),
        body: cipher.open(row.body_ciphertext, entryContext(issuer, subject, date)),
        updatedAt: row.updated_at,
      };
    },
    dates(session, month) {
      return new Set(datesInMonth.all(session.issuer, session.subject, `${month}-01`, `${month}-31`)
        .map(row => row.date));
    },
    save(app, token, csrf, date, entry) {
      return transaction(() => {
        const session = getSession(app, token);
        if (!session) return 401;
        if (!matchesToken(csrf, session.csrf)) return 403;
        const { issuer, subject } = session;
        const title = cipher.seal(entry.title, entryContext(issuer, subject, date, 'title'));
        const body = cipher.seal(entry.body, entryContext(issuer, subject, date));
        saveEntry.run(issuer, subject, date, title, body, Date.now());
        return 200;
      });
    },
    close() { db.close(); },
  };
}
