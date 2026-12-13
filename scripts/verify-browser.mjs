import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { escapeHtml } from '../src/views.mjs';

const modulePath = process.env.HARU_PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright');
const project = fileURLToPath(new URL('../', import.meta.url));
const stateDir = resolve(process.env.HARU_STATE_DIR || join(project, '.local'));
const evidence = resolve(process.env.HARU_EVIDENCE_DIR || join(project, 'evidence'));
const A = 'http://localhost:9000';
const B = 'http://localhost:9001';
const K = 'http://localhost:8080';
const title = '종강 하루 전';
const initialBody = '내일이면 종강이다.';
const body = '내일이면 종강이다. 벌써 곧 3학년이라니 믿기지가 않는다. 겨울방학도 알차게 보내야지.';
const draft = `${title}\n${body}\n저장하지 않은 검증용 문장`;
const testUsers = [];
const outcomes = [];
const captures = [];

await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.HARU_BROWSER_EXECUTABLE || undefined,
  args: ['--disable-background-networking'],
});

function pass(message) {
  outcomes.push(message);
  console.info('PASS', message);
}

async function screenshot(page, filename) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({ path: join(evidence, filename), animations: 'disabled', fullPage: true });
  captures.push(filename);
}

async function evidenceCard(filename, heading, lines, figures) {
  const pictures = await Promise.all(figures.map(async ([label, file]) => {
    const actualScreenshot = await readFile(join(evidence, file));
    return `<figure><figcaption>${escapeHtml(label)}</figcaption>
      <img src="data:image/png;base64,${actualScreenshot.toString('base64')}" alt="${escapeHtml(label)}"></figure>`;
  }));
  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  try {
    await page.setContent(`<!doctype html><html lang="ko"><meta charset="utf-8">
      <style>
        *{box-sizing:border-box} body{margin:0;padding:42px;background:#f6eddf;color:#392a22;font:19px/1.55 system-ui,sans-serif}
        h1{margin:0 0 6px;font-size:37px} p{margin:0 0 20px;color:#624939} ul{margin:0;padding:16px 22px 16px 42px;background:#fff8ed;border:1px solid #dbcab6;border-radius:8px;overflow-wrap:anywhere}
        li+li{margin-top:7px} .images{display:grid;grid-template-columns:repeat(${figures.length},minmax(0,1fr));gap:16px;margin-top:22px}
        figure{margin:0} figcaption{margin-bottom:8px;font-weight:650} img{display:block;width:100%;max-height:650px;object-fit:contain;object-position:left top;border:1px solid #dbcab6}
      </style><h1>${escapeHtml(heading)}</h1><p>로컬 Chrome 실측 기록과 실행 화면</p>
      <ul>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
      <div class="images">${pictures.join('')}</div></html>`);
    await screenshot(page, filename);
  } finally {
    await page.close();
  }
}

async function loginScreen(page) {
  await page.waitForURL(url => url.origin === K);
  await page.locator('#username').waitFor({ state: 'visible' });
  await page.locator('#password').waitFor({ state: 'visible' });
}

async function verifyLoginTheme(page) {
  await page.locator('link[href*="/login/haru-diary/css/haru.css"]').waitFor({ state: 'attached' });
  const brandFont = await page.locator('#kc-header-wrapper').evaluate(element => getComputedStyle(element).fontFamily);
  assert.match(brandFont, /Gowun Batang/);
}

async function signIn(page, user, appOrigin) {
  await loginScreen(page);
  await page.locator('#username').fill(user.username);
  await page.locator('#password').fill(user.password);
  await Promise.all([
    page.waitForURL(url => url.origin === appOrigin && url.pathname === '/'),
    page.locator('#kc-login').click(),
  ]);
}

async function register(context, name, origin = A, capture = false) {
  const user = { username: `haru-qa-${randomBytes(5).toString('hex')}`, password: randomBytes(24).toString('base64url'), name };
  testUsers.push(user);
  const page = await context.newPage();
  await page.goto(origin);
  await loginScreen(page);
  await page.getByRole('link', { name: '회원가입', exact: true }).click();
  const registration = page.locator('#kc-register-form');
  await registration.waitFor();
  await verifyLoginTheme(page);
  if (capture) await screenshot(page, '09-keycloak-registration.png');
  await registration.locator('#username').fill(user.username);
  await registration.locator('#email').fill(`${user.username}@example.test`);
  await registration.locator('#firstName').fill(user.name);
  await registration.locator('#lastName').fill('테스트');
  await registration.locator('#password').fill(user.password);
  await registration.locator('#password-confirm').fill(user.password);
  await Promise.all([
    page.waitForURL(url => url.origin === origin && url.pathname === '/'),
    registration.getByRole('button', { name: '회원가입', exact: true }).click(),
  ]);
  assert.equal(await page.locator('.haru-name').innerText(), user.name);
  return { user, page };
}

async function openBoth(context, user) {
  const write = await context.newPage();
  await write.goto(A);
  await signIn(write, user, A);
  const archive = await context.newPage();
  await archive.goto(B);
  await archive.locator('#haru-reading-title').waitFor();
  return { write, archive };
}

try {
  const settings = { viewport: { width: 1280, height: 800 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' };
  const signup = await browser.newContext(settings);
  const { user } = await register(signup, '김하루', A, true);
  const signupB = await signup.newPage();
  await signupB.goto(B);
  assert.equal(await signupB.locator('.haru-name').innerText(), user.name);
  assert.equal(await signupB.locator('#haru-reading-title').innerText(), '이날 작성한 일기가 없습니다.');
  pass('새 테스트 계정의 회원가입 후 A 로그인과 B SSO 확인');
  await signup.close();

  const context = await browser.newContext(settings);
  const a = await context.newPage();
  await a.goto(A);
  await loginScreen(a);
  await verifyLoginTheme(a);
  await screenshot(a, '01-keycloak-login.png');
  await a.locator('#username').fill(user.username);
  await a.locator('#password').fill('invalid-password-for-ui-check');
  await a.locator('#kc-login').click();
  await a.locator('#input-error').waitFor({ state: 'visible' });
  await signIn(a, user, A);
  pass('하루기록 Keycloak 테마가 적용되고 잘못된 비밀번호 안내 후 정상 로그인 가능');

  const editor = a.locator('#haru-entry');
  const openArchive = a.getByRole('link', { name: '지난 일기 보기' });
  await editor.fill(`${title}\n${initialBody}`);
  await Promise.all([
    a.waitForURL(`${A}/?saved=1`),
    a.getByRole('button', { name: '저장하기' }).click(),
  ]);
  await editor.waitFor();
  assert.ok((await editor.innerText()).includes(initialBody));
  await editor.fill(`${title}\n${body}`);

  const savedResponse = a.waitForResponse(response => response.url() === `${A}/save`);
  await a.getByRole('button', { name: '저장하기' }).click();
  assert.equal((await savedResponse).status(), 303);
  await a.waitForURL(`${A}/?saved=1`);
  assert.match(await a.getByRole('status').innerText(), /^저장됨 · (오전|오후)/);
  await a.getByRole('link', { name: '지난 일기에서 보기' }).waitFor();
  assert.equal(await editor.innerText(), `${title}\n${body}`);
  await screenshot(a, '02-service-a-saved.png');
  pass('A에서 Keycloak 로그인 후 일기 작성·수정·수동 저장');

  await editor.fill(draft);
  const b = await context.newPage();
  const hops = [];
  const observe = response => {
    const request = response.request();
    const url = new URL(request.url());
    if (request.isNavigationRequest()) hops.push({
      origin: url.origin, path: url.pathname, method: request.method(), status: response.status(),
      clientId: url.origin === K && url.pathname.endsWith('/openid-connect/auth') ? url.searchParams.get('client_id') : null,
    });
  };
  b.on('response', observe);
  await b.goto(await openArchive.getAttribute('href'));
  b.off('response', observe);
  await b.locator('#haru-reading-title').waitFor();
  assert.equal(new URL(b.url()).origin, B);
  assert.equal(await b.locator('#haru-reading-title').innerText(), title);
  assert.equal(await b.locator('#haru-reading-body').innerText(), body);
  assert.ok(hops.some(hop => hop.origin === K && hop.clientId === 'diary-archive'));
  assert.ok(hops.some(hop => hop.origin === B && hop.path === '/callback'));
  assert.ok(!hops.some(hop => hop.origin === K && hop.method === 'POST'));
  await screenshot(b, '03-service-b-sso.png');
  pass('같은 브라우저의 B에서 Keycloak 인증을 거쳐 자격 증명 재입력 없이 저장된 일기 확인');
  const navigation = hops.map(hop => `${hop.method} ${hop.origin}${hop.path}${hop.clientId ? '?client_id=' + hop.clientId : ''} → ${hop.status}`);
  await evidenceCard('12-sso-browser-trace.png', '서비스 B 첫 접속 · Chrome 네트워크 응답',
    [...navigation, '이 흐름에서 Keycloak 로그인 양식 제출(POST) 0회'], [['B의 실제 로그인 결과', '03-service-b-sso.png']]);

  const testCookie = (await context.cookies(A)).find(cookie => cookie.name === 'haru_write_sid');
  const digest = createHash('sha256').update(testCookie.value).digest('hex');
  const filename = join(stateDir, 'diary.sqlite');
  const inspection = new DatabaseSync(filename, { readOnly: true });
  let encrypted;
  try {
    encrypted = inspection.prepare(`
      SELECT e.title_ciphertext, e.body_ciphertext FROM entries e
      JOIN sessions s ON e.issuer = s.issuer AND e.subject = s.subject
      WHERE s.token_hash = ? AND s.app = 'write' AND e.date = ?
    `).get(digest, await a.locator('#haru-form input[name=date]').inputValue());
    assert.match(encrypted.title_ciphertext, /^v1\./);
    assert.match(encrypted.body_ciphertext, /^v1\./);
  } finally {
    inspection.close();
  }
  const fileChecks = [];
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      const bytes = await readFile(filename + suffix);
      assert.ok(!bytes.includes(Buffer.from(title)) && !bytes.includes(Buffer.from(body)));
      fileChecks.push(`diary.sqlite${suffix}: 시연 제목·본문 원문 0건`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      fileChecks.push(`diary.sqlite${suffix}: 파일 없음`);
    }
  }
  await evidenceCard('14-encryption-sqlite-and-browser.png', 'SQLite 암호문과 B의 복호화 화면', [
    `실제 SQLite title_ciphertext: ${encrypted.title_ciphertext.slice(0, 66)}…`,
    `실제 SQLite body_ciphertext: ${encrypted.body_ciphertext.slice(0, 66)}…`,
    ...fileChecks,
  ], [['실제 B 화면의 시연 일기', '03-service-b-sso.png']]);
  pass('실제 SQLite의 제목·본문은 암호문이고, B에서 원문을 읽으며, DB 관련 파일에서 시연 원문 0건');

  const guardDialogs = [];
  const dismiss = dialog => { guardDialogs.push(dialog.type()); return dialog.dismiss(); };
  a.on('dialog', dismiss);
  await openArchive.click();
  assert.equal(guardDialogs.at(-1), 'confirm');
  assert.equal(new URL(a.url()).origin, A);
  await a.getByRole('button', { name: '로그아웃' }).click();
  assert.equal(guardDialogs.at(-1), 'confirm');
  await editor.click();
  await Promise.all([
    a.waitForEvent('dialog', { predicate: dialog => dialog.type() === 'beforeunload', timeout: 5000 }),
    a.evaluate(() => { setTimeout(() => window.location.reload(), 0); }),
  ]);
  assert.equal(guardDialogs.at(-1), 'beforeunload');
  assert.match(await editor.innerText(), /저장하지 않은 검증용 문장/);
  a.off('dialog', dismiss);
  pass('저장하지 않은 A 초안에서 메뉴 이동·로그아웃·새로고침 경고, 취소하면 초안 보존');

  const fresh = await browser.newContext(settings);
  const freshB = await fresh.newPage();
  await freshB.goto(B);
  await loginScreen(freshB);
  await screenshot(freshB, '07-fresh-browser-login.png');
  assert.equal((await context.request.get(`${A}/session`)).status(), 204);
  pass('기존 브라우저의 세션이 유효해도 새 브라우저에서는 B 최초 접근 시 Keycloak 로그인 요구');
  await signIn(freshB, user, B);

  const csrf = await a.locator('#haru-form input[name=csrf]').inputValue();
  const date = await a.locator('#haru-form input[name=date]').inputValue();
  let releaseLogout;
  let arrived;
  const logoutIntercepted = new Promise(resolve => { arrived = resolve; });
  await context.route(`${B}/logout`, async route => {
    // Hold the app's completed POST response before the browser follows Keycloak.
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers().location;
    if (response.status() === 303 && location?.startsWith(`${K}/realms/haru-diary/protocol/openid-connect/logout?`)) {
      arrived(performance.now());
      await new Promise(resolve => { releaseLogout = resolve; });
    }
    await route.fulfill({ response });
  });
  await a.bringToFront();
  const aScreen = a.waitForURL(`${A}/signed-out?draft=discarded`);
  const logoutClick = b.getByRole('button', { name: '로그아웃' }).click();
  const start = await Promise.race([
    logoutIntercepted,
    logoutClick.then(() => logoutIntercepted),
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Keycloak 로그아웃 요청이 나타나지 않았습니다.')), 8000);
      timer.unref();
    }),
  ]);
  let aUiMilliseconds;
  try {
    assert.equal((await context.request.get(`${A}/session`)).status(), 401);
    assert.equal((await context.request.get(`${B}/session`)).status(), 401);
    assert.equal((await context.request.post(`${A}/save`, {
      form: { csrf, date, entry: '로그아웃 후 저장 요청\n저장되면 안 되는 테스트 글' },
    })).status(), 401);
    assert.equal((await fresh.request.get(`${B}/session`)).status(), 204);
    await aScreen;
    aUiMilliseconds = Math.round(performance.now() - start);
  } finally {
    releaseLogout?.();
  }
  await logoutClick;
  await b.waitForURL(`${B}/signed-out`);
  await a.locator('#haru-discarded').waitFor();
  assert.match(await a.getByRole('heading', { level: 1 }).innerText(), /오늘 쓰기/);
  assert.match(await b.getByRole('heading', { level: 1 }).innerText(), /지난 일기 보기/);
  await screenshot(a, '04-service-a-signed-out.png');
  await screenshot(b, '05-service-b-signed-out.png');
  await evidenceCard('13-simultaneous-logout.png', 'A·B 동시 로그아웃',
    ['현재 브라우저에서 A와 B의 세션 요청 모두 401.', 'A의 미저장 초안은 강제 로그아웃 안내에 표시.'],
    [[`A · ${a.url()}`, '04-service-a-signed-out.png'], [`B · ${b.url()}`, '05-service-b-signed-out.png']]);
  pass(`B 로그아웃 시 Keycloak의 응답 전부터 A·B 세션과 이전 A 저장 요청 401. 열린 A는 측정 ${aUiMilliseconds}ms 뒤 로그아웃 화면 표시`);
  pass('같은 계정으로 별도 브라우저에서 만든 세션은 유지');

  await b.goto(B);
  await loginScreen(b);
  await screenshot(b, '06-relogin-after-logout.png');
  pass('Keycloak 로그아웃까지 끝난 후 같은 브라우저의 B에서 재인증 요구');
  await context.close();
  await fresh.close();

  const other = await browser.newContext(settings);
  const { page: otherB } = await register(other, '이두루', B);
  await otherB.goto(`${B}/?date=${date}`);
  assert.equal(await otherB.locator('#haru-reading-title').innerText(), '이날 작성한 일기가 없습니다.');
  await otherB.getByRole('link', { name: '오늘 일기 쓰기' }).waitFor();
  assert.ok(await otherB.getByRole('button', { name: '다음 달' }).isDisabled());
  assert.equal(await otherB.locator('a.haru-day-future').count(), 0);
  const future = new Date(`${date}T00:00:00Z`);
  future.setUTCDate(future.getUTCDate() + 1);
  await otherB.goto(`${B}/?date=${future.toISOString().slice(0, 10)}`);
  assert.equal(await otherB.locator('[aria-current="date"]').getAttribute('href'), `/?date=${date}`);
  await screenshot(otherB, '08-account-isolation.png');
  pass('두 번째 계정으로 같은 날짜를 찾아도 첫 계정의 일기가 표시되지 않음');
  await other.close();

  const reverse = await browser.newContext(settings);
  const { write, archive } = await openBoth(reverse, user);
  await write.locator('#haru-entry').fill(`${title}\n검증용으로 잠시 작성한 내용`);
  write.once('dialog', dialog => dialog.accept());
  await Promise.all([
    write.waitForURL(B + '/'),
    write.getByRole('link', { name: '지난 일기 보기', exact: true }).click(),
  ]);
  await write.goto(A);
  assert.doesNotMatch(await write.locator('#haru-entry').innerText(), /검증용으로 잠시 작성한 내용/);
  pass('페이지 이동 경고에서 계속을 선택하면 저장본은 그대로 유지');
  await Promise.all([
    write.waitForURL(`${A}/signed-out`),
    archive.waitForURL(`${B}/signed-out`),
    write.getByRole('button', { name: '로그아웃' }).click(),
  ]);
  assert.equal((await reverse.request.get(`${B}/session`)).status(), 401);
  pass('반대 방향에서도 A 로그아웃 후 B의 세션 종료 확인');
  await reverse.close();

  const compact = await browser.newContext({ ...settings, viewport: { width: 375, height: 780 }, isMobile: true, hasTouch: true });
  const narrow = await compact.newPage();
  await narrow.goto(A);
  await loginScreen(narrow);
  await verifyLoginTheme(narrow);
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await signIn(narrow, user, A);
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await narrow.goto(B);
  await narrow.locator('#haru-reading-title').waitFor();
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await compact.close();
  pass('375px 화면에서 Keycloak 로그인과 A·B 모두 가로 넘침 없이 표시');

  await writeFile(join(evidence, 'verification.md'),
    '# 하루기록 실행 검증\n\n' +
    `- 환경: 실제 Keycloak 26.8.2, Node.js ${process.version}, Chromium ${browser.version()}\n` +
    `- 브라우저 검증 시각: ${new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' }).format(new Date())} KST\n\n` +
    outcomes.map(outcome => `- 통과: ${outcome}\n`).join('') +
    '\n## 실행 화면\n\n' + captures.sort().map(filename => `- [${filename}](${filename})\n`).join('') +
    '\n화면에는 과제 재현에 사용한 예시 일기와 테스트 사용자 이름만 표시됩니다.\n');
} catch (error) {
  const secretValues = testUsers.map(user => user.password);
  let message = error instanceof Error ? error.message : String(error);
  for (const value of secretValues) message = message.replaceAll(value, '[redacted]');
  console.error(message.replace(/(https?:\/\/[^\s"']+?)\?[^\s"']+/g, '$1?[redacted]'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
