# 하루기록 실행 검증

- 환경: 실제 Keycloak 26.8.2, Node.js v24.22.3, Chromium 158.0.8127.108
- 브라우저 검증 시각: 2026. 12. 13. 오후 3:15 KST

- 통과: 새 테스트 계정의 회원가입 후 A 로그인과 B SSO 확인
- 통과: 하루기록 Keycloak 테마가 적용되고 잘못된 비밀번호 안내 후 정상 로그인 가능
- 통과: A에서 Keycloak 로그인 후 일기 작성·수정·수동 저장
- 통과: 같은 브라우저의 B에서 Keycloak 인증을 거쳐 자격 증명 재입력 없이 저장된 일기 확인
- 통과: 실제 SQLite의 제목·본문은 암호문이고, B에서 원문을 읽으며, DB 관련 파일에서 시연 원문 0건
- 통과: 저장하지 않은 A 초안에서 메뉴 이동·로그아웃·새로고침 경고, 취소하면 초안 보존
- 통과: 기존 브라우저의 세션이 유효해도 새 브라우저에서는 B 최초 접근 시 Keycloak 로그인 요구
- 통과: B 로그아웃 시 Keycloak의 응답 전부터 A·B 세션과 이전 A 저장 요청 401. 열린 A는 측정 254ms 뒤 로그아웃 화면 표시
- 통과: 같은 계정으로 별도 브라우저에서 만든 세션은 유지
- 통과: Keycloak 로그아웃까지 끝난 후 같은 브라우저의 B에서 재인증 요구
- 통과: 두 번째 계정으로 같은 날짜를 찾아도 첫 계정의 일기가 표시되지 않음
- 통과: 페이지 이동 경고에서 계속을 선택하면 저장본은 그대로 유지
- 통과: 반대 방향에서도 A 로그아웃 후 B의 세션 종료 확인
- 통과: 375px 화면에서 Keycloak 로그인과 A·B 모두 가로 넘침 없이 표시

## 실행 화면

- [01-keycloak-login.png](01-keycloak-login.png)
- [02-service-a-saved.png](02-service-a-saved.png)
- [03-service-b-sso.png](03-service-b-sso.png)
- [04-service-a-signed-out.png](04-service-a-signed-out.png)
- [05-service-b-signed-out.png](05-service-b-signed-out.png)
- [06-relogin-after-logout.png](06-relogin-after-logout.png)
- [07-fresh-browser-login.png](07-fresh-browser-login.png)
- [08-account-isolation.png](08-account-isolation.png)
- [09-keycloak-registration.png](09-keycloak-registration.png)
- [12-sso-browser-trace.png](12-sso-browser-trace.png)
- [13-simultaneous-logout.png](13-simultaneous-logout.png)
- [14-encryption-sqlite-and-browser.png](14-encryption-sqlite-and-browser.png)

화면에는 과제 재현에 사용한 예시 일기와 테스트 사용자 이름만 표시됩니다.
