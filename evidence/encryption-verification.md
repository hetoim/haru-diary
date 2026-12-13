# 일기 제목과 본문 암호화 검증

시연 일기 「종강 하루 전」으로 2026년 12월 13일 오후 3:15 KST에 암호문 저장과 복호화 화면을 다시 확인했다.

[인증서 강의 34:06](https://www.youtube.com/watch?v=hUiDMdB4oVA&t=2046s)의 대칭키 암호 AES를 저장 데이터에 적용했다. [TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.html#section-2)에서 인증서와 서명은 상대 인증에 쓰이고, 키 교환으로 통신에 쓸 대칭키를 만든다. 하루기록의 저장용 대칭키는 같은 서버의 별도 파일에 두고, [AES-GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final)으로 제목과 본문을 각각 암호화한다.

- 새 테스트 계정에서 A로 저장한 일기의 `title_ciphertext`와 `body_ciphertext`를 실제 SQLite에서 조회했다. 두 항목은 모두 암호문이었다. SQLite DB·WAL·SHM에서 시연 제목과 본문의 원문을 검색한 결과는 각각 0건이었다.
- B는 같은 브라우저에서 Keycloak SSO로 로그인한 뒤 복호화된 제목과 본문을 보여 줬다.
- 저장 형식은 버전, 12바이트 nonce, 16바이트 인증 태그, 암호문이다. 작성자·날짜·필드 구분을 인증 태그로 함께 검증한다. 날짜와 작성자 ID, 저장 시각은 조회에 쓰는 메타데이터다.
- 제목을 추가로 암호화한 뒤 기존 일기 3편의 복호화 결과가 변환 전 데이터와 일치했다. 이전 본문 암호문도 그대로 유지됐다.
- 단위 테스트 3개를 통과했다. 새 nonce, 암호문 변조, 작성자·날짜·필드 바꿔 끼우기, 잘못되거나 누락된 키, 이전 두 스키마의 변환을 확인했다.

[SQLite 조회 결과와 실제 B 화면을 함께 보기](14-encryption-sqlite-and-browser.png) · [A 저장 화면](02-service-a-saved.png) · [전체 브라우저 검증](verification.md)
