import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.mjs';
import { installLoginTheme, themeName } from './install-login-theme.mjs';
import { prepareBodyKey } from './body-key.mjs';

process.umask(0o077);
const project = fileURLToPath(new URL('../', import.meta.url));
const stateDir = resolve(process.env.HARU_STATE_DIR || join(project, '.local'));
const keycloakOnly = process.argv.includes('--keycloak-only');
const appsOnly = process.argv.includes('--apps-only');
if (keycloakOnly && appsOnly) throw new Error('실행 옵션은 하나만 선택하세요.');
const randomSecret = () => randomBytes(24).toString('base64url');
const realm = 'haru-diary';
const authOrigin = 'http://localhost:8080';
const issuer = `${authOrigin}/realms/${realm}`;
const origins = { write: 'http://localhost:9000', archive: 'http://localhost:9001' };
const clientIds = { write: 'diary-write', archive: 'diary-archive' };
const children = [];
let stopping = false;

await mkdir(stateDir, { recursive: true, mode: 0o700 });
const configPath = join(stateDir, 'demo.json');
let config;
try {
  config = JSON.parse(await readFile(configPath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  config = {
    user: { username: 'haru', password: randomSecret() },
    otherUser: { username: 'duru', password: randomSecret() },
    admin: { username: 'haru-admin', password: randomSecret() },
    clientSecrets: { write: randomSecret(), archive: randomSecret() },
  };
  await writeFile(configPath, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
}

const appEnv = {
  HARU_ISSUER: issuer,
  HARU_WRITE_SECRET: config.clientSecrets.write,
  HARU_ARCHIVE_SECRET: config.clientSecrets.archive,
  HARU_DB: join(stateDir, 'diary.sqlite'),
  HARU_BODY_KEY_FILE: resolve(process.env.HARU_BODY_KEY_FILE || join(stateDir, 'diary-body.key')),
};
await writeFile(join(stateDir, 'apps.env'),
  Object.entries(appEnv).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n',
  { mode: 0o600 });

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());

function launch(command, args, options) {
  const child = spawn(command, args, { ...options, stdio: 'inherit' });
  children.push(child);
  child.once('error', error => {
    console.error('실행 실패:', error.message);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (stopping) return;
    console.error(`프로세스가 종료되었습니다 (${code ?? signal}).`);
    stop(1);
  });
  return child;
}

async function startKeycloak() {
  if (!process.env.KEYCLOAK_HOME) throw new Error('KEYCLOAK_HOME에 Keycloak을 푼 폴더를 지정하세요.');
  const home = resolve(process.env.KEYCLOAK_HOME);
  await installLoginTheme(home);
  const importDir = join(home, 'data', 'import');
  const userDetails = [
    [config.user, '김하루'],
    [config.otherUser, '이두루'],
  ];
  const definition = {
    realm,
    displayName: '하루기록',
    loginTheme: themeName,
    enabled: true,
    sslRequired: 'none',
    registrationAllowed: true,
    verifyEmail: false,
    internationalizationEnabled: true,
    supportedLocales: ['ko'],
    defaultLocale: 'ko',
    ssoSessionIdleTimeout: 28800,
    ssoSessionMaxLifespan: 28800,
    clients: Object.entries(origins).map(([app, origin]) => ({
      clientId: clientIds[app],
      name: app === 'write' ? '하루기록 · 오늘 쓰기' : '하루기록 · 지난 일기 보기',
      enabled: true,
      protocol: 'openid-connect',
      publicClient: false,
      clientAuthenticatorType: 'client-secret',
      secret: config.clientSecrets[app],
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      redirectUris: [`${origin}/callback`],
      attributes: {
        'pkce.code.challenge.method': 'S256',
        'post.logout.redirect.uris': `${origin}/signed-out`,
      },
    })),
    users: userDetails.map(([user, name]) => ({
      username: user.username,
      enabled: true,
      firstName: name,
      lastName: '테스트',
      email: `${user.username}@example.test`,
      emailVerified: true,
      credentials: [{ type: 'password', value: user.password, temporary: false }],
      requiredActions: [],
    })),
  };
  await mkdir(importDir, { recursive: true, mode: 0o700 });
  await writeFile(join(importDir, `${realm}-realm.json`), JSON.stringify(definition, null, 2), { mode: 0o600 });
  launch(join(home, 'bin', 'kc.sh'), [
    'start-dev', '--import-realm', '--http-host=127.0.0.1', `--hostname=${authOrigin}`,
  ], {
    cwd: home,
    env: {
      ...process.env,
      KC_BOOTSTRAP_ADMIN_USERNAME: config.admin.username,
      KC_BOOTSTRAP_ADMIN_PASSWORD: config.admin.password,
    },
  });
}

async function waitForKeycloak() {
  const metadataUrl = `${issuer}/.well-known/openid-configuration`;
  for (let attempt = 0; attempt < 120 && !stopping; attempt++) {
    try {
      const response = await fetch(metadataUrl, { signal: AbortSignal.timeout(1000) });
      if (response.ok && (await response.json()).issuer === issuer) return true;
    } catch {
      // Keycloak can take several seconds to accept connections during realm import.
    }
    await wait(750);
  }
  return false;
}

try {
  if (!appsOnly) await startKeycloak();
  if (!await waitForKeycloak()) throw new Error('Keycloak Realm이 시작되지 않았습니다.');
  if (!keycloakOnly && !stopping) {
    const bodyKey = prepareBodyKey(appEnv.HARU_BODY_KEY_FILE, appEnv.HARU_DB);
    openStore(appEnv.HARU_DB, bodyKey).close();
    for (const app of Object.keys(origins)) {
      launch(process.execPath, [join(project, 'src', 'server.mjs'), app], {
        cwd: project, env: { ...process.env, ...appEnv },
      });
    }
  }
  if (!stopping) console.info(`로컬 테스트 계정 설정: ${configPath}`);
} catch (error) {
  console.error(error.message);
  stop(1);
}
