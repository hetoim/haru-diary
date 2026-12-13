import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as oidc from 'openid-client';
import { readBodyKey } from './body-crypto.mjs';
import { todayInSeoul, validDate } from './dates.mjs';
import { LOGIN_SECONDS, SESSION_SECONDS, matchesToken, openStore, randomToken } from './store.mjs';
import { archivePage, composePage, signedOutPage } from './views.mjs';

process.umask(0o077);
const origins = { write: 'http://localhost:9000', archive: 'http://localhost:9001' };
const definitions = {
  write: { label: '오늘 쓰기', clientId: 'diary-write', secret: process.env.HARU_WRITE_SECRET },
  archive: { label: '지난 일기 보기', clientId: 'diary-archive', secret: process.env.HARU_ARCHIVE_SECRET },
};
const key = process.argv[2];
const definition = definitions[key];
if (!Object.hasOwn(definitions, key) || !definition.secret) {
  throw new Error('run-local.mjs로 실행하거나 서비스 종류와 클라이언트 설정을 지정하세요.');
}

const app = { key, origins, origin: origins[key], ...definition };
const issuer = new URL(process.env.HARU_ISSUER || 'http://localhost:8080/realms/haru-diary');
if (issuer.origin !== 'http://localhost:8080') throw new Error('로컬 Keycloak 주소를 확인하세요.');
const configuration = await oidc.discovery(issuer, app.clientId,
  { id_token_signed_response_alg: 'RS256' }, oidc.ClientSecretBasic(app.secret), {
    timeout: 6,
    execute: [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks],
  });
const store = openStore(resolve(process.env.HARU_DB || '.local/diary.sqlite'),
  readBodyKey(resolve(process.env.HARU_BODY_KEY_FILE || '.local/diary-body.key')));
const sessionCookie = `haru_${key}_sid`;
const loginCookie = state => `haru_${key}_login_${state}`;
const assets = new Map([
  ['/assets/diary.css', ['diary.css', 'text/css; charset=utf-8']],
  ['/assets/diary.js', ['diary.js', 'text/javascript; charset=utf-8']],
  ['/assets/fonts/GowunBatang-Regular.ttf', ['fonts/GowunBatang-Regular.ttf', 'font/ttf']],
  ['/assets/fonts/GowunBatang-Bold.ttf', ['fonts/GowunBatang-Bold.ttf', 'font/ttf']],
]);
const limit = 160 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cookies(request) {
  return new Map((request.headers.cookie || '').split(';').flatMap(pair => {
    const index = pair.indexOf('=');
    return index < 1 ? [] : [[pair.slice(0, index).trim(), pair.slice(index + 1).trim()]];
  }));
}

function setCookie(response, name, value, age, path = '/') {
  response.appendHeader('Set-Cookie', `${name}=${value}; Path=${path}; Max-Age=${age}; HttpOnly; SameSite=Lax`);
}

function headers(response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy',
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self' http://localhost:8080; frame-ancestors 'none'; base-uri 'none'");
}

function html(response, body, status = 200) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(body);
}

function redirect(response, location) {
  response.writeHead(303, { Location: String(location) });
  response.end();
}

async function readForm(request) {
  const type = request.headers['content-type']?.split(';', 1)[0];
  if (type !== 'application/x-www-form-urlencoded') throw new HttpError(415, '지원하지 않는 요청 형식입니다.');
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new HttpError(413, '일기 내용이 너무 깁니다.');
  }
  let length = 0;
  const chunks = [];
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > limit) throw new HttpError(413, '일기 내용이 너무 깁니다.');
      chunks.push(chunk);
    }
  } finally {
    if (!request.complete) request.resume();
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function readEntry(submitted) {
  const [title = '', ...lines] = submitted.trim().split(/\r?\n/);
  const entry = { title: title.trim(), body: lines.join('\n').trim() };
  if (!entry.title || !entry.body) return { message: '첫 줄에 제목을, 다음 줄에 일기를 써 주세요.' };
  if (entry.title.length > 120 || entry.body.length > 10000) {
    return { message: '제목은 120자, 본문은 10,000자 안으로 써 주세요.' };
  }
  return { entry };
}

async function beginLogin(response) {
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  const browserKey = randomToken();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(verifier);
  store.rememberLogin(app.key, state, browserKey, verifier, nonce);
  setCookie(response, loginCookie(state), browserKey, LOGIN_SECONDS, '/callback');
  return redirect(response, oidc.buildAuthorizationUrl(configuration, {
    redirect_uri: `${app.origin}/callback`,
    scope: 'openid profile',
    state, nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  }));
}

async function finishLogin(url, requestCookies, response) {
  const state = url.searchParams.get('state');
  if (!state || !/^[\w-]{32,128}$/.test(state)) throw new HttpError(400, '로그인 요청을 확인할 수 없습니다.');
  const name = loginCookie(state);
  const browserKey = requestCookies.get(name);
  setCookie(response, name, '', 0, '/callback');
  const attempt = browserKey && store.takeLogin(app.key, state, browserKey);
  if (!attempt) throw new HttpError(400, '로그인에 시간이 오래 걸렸습니다. 다시 로그인해 주세요.');

  let tokens;
  try {
    tokens = await oidc.authorizationCodeGrant(configuration, url, {
      expectedState: state, expectedNonce: attempt.nonce, pkceCodeVerifier: attempt.verifier,
    });
  } catch {
    throw new HttpError(400, '인증을 완료하지 못했습니다. 다시 로그인해 주세요.');
  }
  const claims = tokens.claims();
  if (!tokens.id_token || claims?.iss !== issuer.href ||
      typeof claims.sub !== 'string' || !claims.sub || typeof claims.sid !== 'string' || !claims.sid) {
    throw new HttpError(400, 'Keycloak 로그인 세션을 확인할 수 없습니다.');
  }

  const token = store.startSession(app.key, claims, tokens.id_token);
  if (!token) {
    return redirect(response, oidc.buildEndSessionUrl(configuration, {
      id_token_hint: tokens.id_token,
      post_logout_redirect_uri: `${app.origin}/signed-out`,
    }));
  }
  setCookie(response, sessionCookie, token, SESSION_SECONDS);
  redirect(response, '/');
}

async function sendAsset(path, response) {
  const [relative, type] = assets.get(path);
  const filename = fileURLToPath(new URL(`../public/${relative}`, import.meta.url));
  const metadata = await stat(filename);
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': metadata.size,
    'Cache-Control': path.startsWith('/assets/fonts/') ? 'public, max-age=3600' : 'no-cache',
  });
  createReadStream(filename).on('error', () => response.destroy()).pipe(response);
}

async function handle(request, response) {
  headers(response);
  const url = new URL(request.url, app.origin);
  if (url.origin !== app.origin) throw new HttpError(400, '잘못된 요청입니다.');
  const { pathname } = url;
  const method = request.method;
  if (method === 'GET' && assets.has(pathname)) return sendAsset(pathname, response);
  if (method === 'GET' && pathname === '/health') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end(app.key);
  }
  if (method === 'GET' && pathname === '/signed-out') {
    return html(response, signedOutPage(app, { discarded: app.key === 'write' && url.searchParams.get('draft') === 'discarded' }));
  }
  const requestCookies = cookies(request);
  if (method === 'GET' && pathname === '/callback') return finishLogin(url, requestCookies, response);
  const token = requestCookies.get(sessionCookie);
  const session = store.getSession(app.key, token);
  if (method === 'GET' && pathname === '/login') return session ? redirect(response, '/') : beginLogin(response);
  if (method === 'GET' && pathname === '/session') {
    response.writeHead(session ? 204 : 401);
    return response.end();
  }
  if (method === 'POST' && pathname === '/logout') {
    if (!session) return redirect(response, '/signed-out');
    const form = await readForm(request);
    if (!matchesToken(form.get('csrf'), session.csrf)) throw new HttpError(403, '다시 로그인한 뒤 요청해 주세요.');

    const endSession = oidc.buildEndSessionUrl(configuration, {
      id_token_hint: session.id_token,
      post_logout_redirect_uri: `${app.origin}/signed-out`,
    });
    // Commit local revocation before redirecting to Keycloak.
    store.endSession(session);
    setCookie(response, sessionCookie, '', 0);
    return redirect(response, endSession);
  }

  if (method === 'POST' && pathname === '/save' && app.key === 'write') {
    if (!session) throw new HttpError(401, '로그인한 뒤 일기를 저장할 수 있어요.');
    const form = await readForm(request);
    if (!matchesToken(form.get('csrf'), session.csrf)) throw new HttpError(403, '다시 로그인한 뒤 저장해 주세요.');
    const date = todayInSeoul();
    const submitted = form.get('entry') || '';
    const { entry, message } = readEntry(submitted);
    if (form.get('date') !== date || message) {
      const freshSession = store.getSession(app.key, token);
      if (!freshSession) throw new HttpError(401, '로그인한 뒤 일기를 저장할 수 있어요.');
      return html(response, composePage(app, freshSession, date, {
        submitted, error: form.get('date') !== date ? '날짜가 바뀌었습니다. 새 날짜를 확인하고 다시 저장해 주세요.' : message,
      }), 422);
    }
    const result = store.save(app.key, token, form.get('csrf'), date, entry);
    if (result === 401) throw new HttpError(401, '로그인한 뒤 일기를 저장할 수 있어요.');
    if (result === 403) throw new HttpError(403, '다시 로그인한 뒤 저장해 주세요.');
    return redirect(response, '/?saved=1');
  }

  if (method !== 'GET' || pathname !== '/') throw new HttpError(404, '페이지를 찾을 수 없습니다.');
  if (!session) return redirect(response, '/login');
  const today = todayInSeoul();
  if (app.key === 'write') {
    return html(response, composePage(app, session, today, { entry: store.entry(session, today) }));
  }
  const requested = url.searchParams.get('date');
  const date = validDate(requested) && requested <= today ? requested : today;
  return html(response, archivePage(app, session, date, today, store.dates(session, date.slice(0, 7)), store.entry(session, date)));
}

const server = createServer((request, response) => {
  handle(request, response).catch(error => {
    if (response.headersSent) return response.destroy();
    if (error instanceof HttpError) {
      return html(response, signedOutPage(app, { heading: error.message, detail: '' }), error.status);
    }
    console.error(`${app.key}: ${error.name}`, error.code || '');
    html(response, signedOutPage(app, { heading: '일시적으로 요청을 처리하지 못했습니다.', detail: '잠시 후 다시 시도해 주세요.' }), 500);
  });
});
server.listen(Number(new URL(app.origin).port), '127.0.0.1', () => console.info(`${app.label}: ${app.origin}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => store.close()));
