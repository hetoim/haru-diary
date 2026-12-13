# 하루기록

오늘 일기를 쓰는 서비스와 지난 일기를 읽는 서비스를 Keycloak으로 연결한 SSO 실습입니다. 같은 브라우저에서 A에 로그인하면 B를 열 때 자격 증명을 다시 입력할 필요가 없습니다. 한쪽에서 로그아웃하면 같은 Keycloak 세션에 연결된 두 앱의 세션이 끝납니다.

## 소스코드

[하루기록 전체 소스코드 받기](./haru-diary-source.zip)

ZIP을 풀면 `haru-diary/`에 두 서비스의 소스코드, Keycloak 로그인 테마와 실행 스크립트, 암호화 테스트, 브라우저 검증 캡처가 들어 있습니다. 세부 설정은 압축을 푼 뒤 `README.md`를 참고하세요.

## 실행

Node.js 24 이상, pnpm, OpenJDK 25, Keycloak 26.8.2가 필요합니다.

```sh
cd haru-diary
pnpm install --frozen-lockfile
export KEYCLOAK_HOME="/path/to/keycloak-26.8.2"
pnpm start
```

| 구성 | 로컬 주소 |
| --- | --- |
| A · 오늘 쓰기 | http://localhost:9000 |
| B · 지난 일기 보기 | http://localhost:9001 |
| Keycloak | http://localhost:8080 |

A에서 회원가입하거나 생성된 테스트 계정으로 로그인할 수 있습니다. 테스트 계정의 초기 정보는 로컬 실행 시 `.local/demo.json`에 생성됩니다.

## 검증

`pnpm test`로 암호화 단위 테스트를 실행할 수 있습니다. `evidence/verification.md`에는 「종강 하루 전」을 사용한 SSO와 동시 로그아웃 결과가 있습니다. 제목과 본문을 각각 AES-256-GCM으로 암호화해 SQLite에 저장했으며, B에서 복호화한 화면과 SQLite 조회 결과를 `evidence/14-encryption-sqlite-and-browser.png`에 담았습니다.
