import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readBodyKey } from '../src/body-crypto.mjs';

export function prepareBodyKey(keyFile, databaseFile) {
  try {
    return readBodyKey(keyFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  if (existsSync(databaseFile)) {
    const db = new DatabaseSync(databaseFile, { readOnly: true });
    try {
      const columns = db.prepare('PRAGMA table_info(entries)').all();
      if (columns.some(column => column.name === 'body_ciphertext')) {
        throw new Error('암호화된 일기의 키 파일이 없습니다. 기존 키 파일을 복원해 주세요.');
      }
    } finally {
      db.close();
    }
  }

  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return readBodyKey(keyFile);
}
