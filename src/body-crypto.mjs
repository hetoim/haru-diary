import { createCipheriv, createDecipheriv, createSecretKey, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const version = 'v1';
const algorithm = 'aes-256-gcm';
const ivBytes = 12;
const tagBytes = 16;
const encode = bytes => bytes.toString('base64url');

export function readBodyKey(filename) {
  const bytes = readFileSync(filename);
  if (bytes.length !== 32) throw new Error('일기 본문 암호화 키는 32바이트여야 합니다.');
  return bytes;
}

export function entryContext(issuer, subject, date, field = 'body') {
  // Keep the original body context so existing encrypted entries still decrypt.
  return [field === 'title' ? 'entry-title' : 'entry', issuer, subject, date];
}

export function createBodyCipher(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== 32) throw new Error('일기 본문 암호화 키를 확인하세요.');
  const key = createSecretKey(bytes);
  const associatedData = context => Buffer.from(JSON.stringify(['haru-diary', version, ...context]), 'utf8');

  return {
    seal(plaintext, context) {
      const iv = randomBytes(ivBytes);
      const cipher = createCipheriv(algorithm, key, iv, { authTagLength: tagBytes });
      cipher.setAAD(associatedData(context));
      const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return [version, encode(iv), encode(cipher.getAuthTag()), encode(encrypted)].join('.');
    },

    open(envelope, context) {
      const [format, ...parts] = envelope.split('.');
      const [iv, tag, encrypted] = parts.map(part => Buffer.from(part, 'base64url'));
      if (format !== version || parts.length !== 3 || iv.length !== ivBytes || tag.length !== tagBytes ||
          parts.some((part, index) => part !== encode([iv, tag, encrypted][index]))) {
        throw new Error('일기 본문의 암호화 형식을 확인할 수 없습니다.');
      }
      const decipher = createDecipheriv(algorithm, key, iv, { authTagLength: tagBytes });
      decipher.setAAD(associatedData(context));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    },
  };
}
