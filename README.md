# 하루기록

하루에 한 편 쓰는 개인 일기 서비스입니다. **오늘 쓰기(A)**에서 작성하거나 고친 일기를 저장하고, **지난 일기 보기(B)**에서 날짜를 골라 읽습니다. 두 서비스는 같은 브라우저의 Keycloak 로그인을 재사용합니다.

소스코드는 이 저장소에서 바로 볼 수 있고, 같은 내용을 [ZIP 파일](./haru-diary-source.zip)로도 받을 수 있습니다.

| 구성 | 로컬 주소 | 역할 |
| --- | --- | --- |
| A · 오늘 쓰기 | http://localhost:9000 | 한국 시간 기준 오늘 일기 작성·수정과 버튼 저장 |
| B · 지난 일기 보기 | http://localhost:9001 | 월별 달력과 날짜별 일기 조회 |
| Keycloak | http://localhost:8080 | Realm `haru-diary`에 A·B의 OIDC 클라이언트 등록 및 로그인 |

## 실행

Node.js 24 이상, pnpm, OpenJDK 25와 [Keycloak 26.8.2](https://github.com/keycloak/keycloak/releases/tag/26.8.2)가 필요합니다. macOS에서는 Java 25가 설치되어 있다면 `export JAVA_HOME="$(/usr/libexec/java_home -v 25)"`로 선택할 수 있습니다.

```sh
pnpm install --frozen-lockfile
export KEYCLOAK_HOME="/absolute/path/to/keycloak-26.8.2"
pnpm start
```

실행기는 하루기록 로그인 테마를 설치하고, Keycloak Realm과 테스트 계정 두 개를 준비한 뒤 두 앱을 시작합니다. 기존 Realm을 재사용하는 경우 Keycloak 관리 콘솔의 **Realm settings → Themes → Login theme**에서 `haru-diary`를 선택합니다. Keycloak 배포본은 이 프로젝트에서 전용으로 사용하는 것을 권장합니다. macOS/Linux를 대상으로 한 로컬 실습 구성입니다.

- 테스트 계정 `haru`, `duru`의 최초 비밀번호는 프로젝트의 `.local/demo.json`에 생성됩니다. 해당 파일의 `user`와 `otherUser` 항목을 참고하세요.
- 로그인 화면의 **회원가입**에서 자신의 테스트 계정을 만들 수도 있습니다. 로컬 실습 Realm에서는 이메일 확인 메일 없이 가입 후 바로 이용할 수 있습니다.
- SQLite 데이터와 앱 환경 설정도 `.local/`에 저장합니다. `HARU_STATE_DIR`을 지정하면 이 위치를 바꿀 수 있습니다.
- 앱과 Keycloak은 모두 루프백 주소에서만 수신합니다. 실행 중인 터미널에서 Ctrl+C를 누르면 종료됩니다.

## 시연

1. 브라우저에서 A를 열고 Keycloak의 테스트 계정 `haru`로 로그인합니다.
2. 첫 줄에 제목, 다음 줄부터 본문을 입력하고 **저장하기**를 누릅니다. 오늘 글을 고쳐 다시 저장하면 같은 날짜의 기록이 갱신됩니다.
3. 저장 시각 옆 **지난 일기에서 보기**를 누르면 같은 브라우저에서 자격 증명 재입력 없이 B가 열립니다. B에서는 오늘까지의 날짜를 조회할 수 있습니다.
4. A와 B를 각각 탭에 연 상태에서 한쪽의 **로그아웃**을 누릅니다. 열린 반대편 탭도 로그아웃 안내로 전환되고, 두 서비스는 기존 앱 세션의 이후 요청을 거부합니다.
5. 같은 브라우저에서 B를 다시 열면 Keycloak 로그인을 요구합니다. 별도 브라우저 프로필이나 새 시크릿 세션으로 B를 열어도 로그인 화면이 나타납니다.
6. 별도 세션에서 `duru`로 로그인하면 `haru`가 저장한 일기가 표시되지 않습니다.
7. 새 브라우저에서 **회원가입**을 통해 계정을 만들고 A를 연 뒤, B에 접속하면 별도 가입이나 재로그인 없이 같은 계정으로 이용할 수 있습니다.

## 동작 구조

- A와 B는 별도 Node.js 프로세스이고 OIDC 클라이언트 ID는 각각 `diary-write`, `diary-archive`입니다. 인증 코드를 PKCE S256으로 교환하고 `state`, `nonce`, ID 토큰의 서명을 검증합니다. 두 앱은 각각의 HttpOnly 세션 쿠키를 사용합니다.
- 일기는 검증된 `iss`와 `sub`를 기준으로 조회합니다. 저장 시 `작성자 + 날짜`가 같은 글을 갱신합니다. 오늘 날짜는 브라우저 설정과 관계없이 서버가 한국 시간으로 계산합니다.
- 로그아웃 요청이 들어오면 두 앱이 공유하는 SQLite에서 같은 `iss + sid`의 앱 세션을 **한 트랜잭션으로 무효화**한 다음, 브라우저를 Keycloak의 로그아웃 주소로 보냅니다. 종료 기록을 남겨 도중에 이전 인증 응답이 도착해도 같은 세션을 다시 만들 수 없게 합니다.
- 열린 화면의 세션 확인 주기는 600ms입니다. 탭을 다시 선택할 때도 확인하며, 서버의 접근 차단은 화면 전환 전에 적용됩니다. 다른 브라우저의 별도 로그인은 유지됩니다.
- A에 미저장 변경이 있으면 메뉴 이동, 로그아웃, 새로고침 전에 확인합니다. B에서 먼저 로그아웃한 경우에는 A에서도 곧바로 세션을 종료하고 미저장 변경이 저장되지 않았음을 안내합니다.
- 이 프로젝트의 동시 로그아웃은 A 또는 B의 로그아웃 버튼에서 시작합니다.

## 제목과 본문 암호화

[인증서 강의 34:06](https://www.youtube.com/watch?v=hUiDMdB4oVA&t=2046s)에 등장한 대칭키 암호 **AES**를 저장 데이터에 적용했습니다. 인증서 기반 [TLS 1.3 연결](https://www.rfc-editor.org/rfc/rfc8446.html#section-2)에서는 인증서와 서명으로 상대를 확인하고, 키 교환에서 얻은 비밀로 통신에 쓸 대칭키를 만듭니다. 하루기록에서는 서버가 저장용 키를 별도 파일에 두고, AES의 [GCM 모드](https://csrc.nist.gov/pubs/sp/800/38/d/final)로 일기를 암호화하고 변조를 확인합니다.

- A는 저장할 때 제목과 본문을 각각 **AES-256-GCM**으로 암호화합니다. 암호화할 때마다 새 12바이트 nonce를 만들며, DB에는 암호문과 인증 태그를 저장합니다. 달력 조회와 접근 제어에 쓰는 작성자 ID, 날짜, 저장 시각은 조회용 메타데이터입니다.
- B는 로그인한 사용자의 일기를 조회한 뒤 서버에서 원문을 복호화합니다. 제목·본문 구분, 작성자, 날짜를 인증 태그로 함께 검증해 암호문이 다른 기록이나 필드로 옮겨져도 복호화가 거부됩니다.
- 32바이트 키는 같은 서버의 별도 파일 `.local/diary-body.key`에 보관하며 두 서비스가 사용합니다. 저장 데이터 암호화는 DB 파일이 단독으로 유출될 때 제목과 본문을 보호합니다. `HARU_BODY_KEY_FILE`로 위치를 지정할 수 있고, 재설치·복원 시에는 DB와 사용 중인 키를 함께 보관해야 합니다.
- 이전 버전에서 저장한 평문 제목과 본문은 두 앱이 시작되기 전에 자동으로 변환됩니다. 이미 암호화된 기존 본문은 같은 암호문을 계속 사용합니다.

## 브라우저 검증

검증 스크립트는 Keycloak의 로그인 폼부터 앱 화면까지 실제 브라우저에서 점검합니다. 서버 세 개를 켜 둔 상태에서 Playwright가 설치된 환경에서 실행하세요.

```sh
pnpm add -D playwright
pnpm exec playwright install chromium
node scripts/verify-browser.mjs
```

설치된 Chrome을 사용하려면 `HARU_BROWSER_EXECUTABLE`에 실행 파일 경로를 지정합니다. 이미 설치된 Playwright를 사용하려면 `HARU_PLAYWRIGHT_MODULE`에 해당 패키지의 `index.mjs` 경로를 지정합니다. DB를 대조할 수 있도록 서버 실행 때와 동일한 `HARU_STATE_DIR`을 사용합니다.

검증 스크립트는 회원가입으로 새 테스트 계정을 만들어 시연용 일기를 저장합니다. `evidence/`에 실행 결과와 캡처를 남깁니다. 첫 B 접속 증거는 실제 Chrome의 탐색 응답을 기록한 것으로, 인증 요청에서 공개해도 되는 `client_id`만 표시합니다.

암호화와 복호화, 변조 거부, 기존 일기 변환은 `pnpm test`로 확인할 수 있습니다. [실제 실행 검증과 캡처](evidence/encryption-verification.md)도 함께 제공됩니다.

화면의 고운바탕 글꼴은 [Google Fonts 배포본](https://github.com/google/fonts/tree/main/ofl/gowunbatang)을 포함하며, 라이선스는 `public/fonts/OFL.txt`에 있습니다.
