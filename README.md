# 동네마켓 (town.tgaitech.com)

대한민국4차산업협회·TGAI가 운영하는 동네 새 상품·중고거래 + 강사·서비스 + 강사 소식 서비스입니다.
주소는 town.tgaitech.com으로 확정됐습니다.
Python 3 표준 라이브러리(`http.server` + `sqlite3`)만 사용하므로 의존성 설치 없이 바로 실행됩니다.

## 지금 되는 것

- 회원가입·로그인·로그아웃 (이메일+비밀번호, PBKDF2 해시, HttpOnly 세션 쿠키)
- 새 상품·중고거래: 상품 등록(새 상품/중고 구분, 사진 업로드 3MB 제한), 목록, 검색, 카테고리·새 상품/중고 필터, 상세 배지, 본인만 수정·삭제, 찜
- 강사·서비스: 서비스 등록, 목록, 분야 검색, 상세, 상담 문의(채팅으로 접수)
- 채팅: 상품/서비스에서 채팅 시작, 메시지 송수신(3초 폴링), 내 채팅 목록
- 신고·차단: 글/사용자 신고, 차단한 사용자 글 숨김, 차단 시 메시지 전송 차단
- 내 정보: 내 글, 찜, 차단 목록, 닉네임·내 동네 설정
- 내 동네 설정과 동네 필터
- 강사 소식: 새 강사 소개·강의·행사 일정·기관 출강 소식·자격 과정 상담 안내 목록/상세(일반 사용자는 읽기 전용)
- 관리자: 환경변수로 지정한 관리자 계정이 강사 소식 등록·수정·삭제, 신고 확인, 글 숨김/복원, 회원 정지
- 모바일 우선 반응형 한국어 UI, 샘플 데이터 없이 빈 상태에서 시작

## 아직 안 되는 것 (정직하게)

- **결제·안전거래는 아직 연동되지 않았습니다.** 화면에 "안전결제 준비 중"으로 표시됩니다.
  가짜 결제 화면은 만들지 않았습니다. PG 연동 자리(환경변수)만 준비돼 있습니다.
- 전화번호 인증, 카카오 로그인, 실시간 푸시 알림은 없습니다.
- 자격 과정은 상담·제휴 교육기관 연계로만 표현합니다. 협회가 자격증을 직접 발급하는 것처럼 쓰지 않습니다.

## 로컬 실행

```bash
cd dongne-market-service
python3 server.py
# 브라우저에서 http://127.0.0.1:8080 열기
```

관리자 계정을 만들려면 환경변수로 지정하고 실행합니다. 비밀번호를 코드나 문서에 적지 마세요.

```bash
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='여기에-관리자-비밀번호' python3 server.py
```

환경변수:

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8080` | 서버 포트 |
| `HOST` | `127.0.0.1` | 바인딩 주소. 공개 시 리버스 프록시 뒤에서 실행 권장 |
| `DATA_DIR` | `./data` | SQLite DB 위치 |
| `UPLOAD_DIR` | `./uploads` | 업로드 사진 위치 |
| `ADMIN_EMAIL` | 없음 | 관리자 이메일(시작 시 생성/승격) |
| `ADMIN_PASSWORD` | 없음 | 관리자 비밀번호(환경변수로만 전달) |
| `COOKIE_SECURE` | 없음 | `1`이면 세션 쿠키에 Secure 속성. HTTPS 배포 시 권장 |
| `PG_PROVIDER` | 없음 | 결제 대행사 이름. 비어 있으면 결제 비활성 표시 |
| `PG_CLIENT_KEY` | 없음 | PG 공개 키 자리 |
| `PG_SECRET_KEY` | 없음 | PG 비밀 키 자리. 절대 코드/문서에 넣지 않음 |

## Oracle 서버 배포 순서

1. 서버에 Python 3가 있는지 확인합니다: `python3 --version`
2. 이 폴더를 서버로 복사합니다. 예: `scp -r dongne-market-service 사용자@서버주소:~/`
3. 서버에서 실행 테스트: `cd ~/dongne-market-service && python3 server.py`
4. 계속 켜 두려면 systemd 서비스를 등록합니다. 예시 파일 `deploy/dongne-market.service`를
   `/etc/systemd/system/`에 복사하고, 사용자명·경로·관리자 환경변수를 실제 값으로 바꾼 뒤:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now dongne-market
   sudo systemctl status dongne-market
   ```

   관리자 비밀번호 같은 비밀 값은 서비스 파일에 직접 쓰기보다
   `EnvironmentFile=/etc/dongne-market.env`로 분리하고 그 파일 권한을 `600`으로 제한하세요.
5. 방화벽에서는 앱 포트(8080)를 외부에 직접 열지 말고, 아래 리버스 프록시만 공개하세요.

## 도메인 연결 (리버스 프록시·HTTPS)

1. 도메인 DNS에서 원하는 서브도메인(예: `town.tgaitech.com`)의 A 레코드를 Oracle 서버 공인 IP로 연결합니다.
2. 서버에 Nginx 또는 Caddy를 설치합니다.
   - Caddy는 HTTPS 인증서를 자동 발급해 가장 간단합니다. 예시 `deploy/Caddyfile.example` 참고.
   - Nginx를 쓰면 예시 `deploy/nginx.example.conf`를 참고하고, 인증서는 Let's Encrypt(certbot)로 발급합니다.
3. 리버스 프록시가 `127.0.0.1:8080`으로 넘기도록 설정합니다.
4. HTTPS가 붙으면 환경변수 `COOKIE_SECURE=1`을 켜고 서비스를 재시작합니다.
5. 브라우저에서 `https://town.tgaitech.com` 접속과 회원가입·글쓰기를 확인합니다.

앱 출시로 이어가려면, 먼저 이 웹 서비스를 PWA(홈 화면 설치)로 만들고,
그다음 같은 화면을 감싸 안드로이드·아이폰 앱으로 빌드해 스토어 심사를 받는 순서가 현실적입니다.

## 백업

백업 대상은 두 가지입니다.

- 데이터베이스: `data/market.db` (회원·글·채팅·신고)
- 업로드 사진: `uploads/` 폴더

서버에서 매일 백업하는 예시(크론):

```bash
# crontab -e 에 추가. 경로는 실제 설치 위치로 바꾸세요.
0 4 * * * cd ~/dongne-market-service && tar czf ~/backup-market-$(date +\%F).tar.gz data uploads
```

SQLite는 실행 중에도 복사할 수 있지만, 안전하게 하려면
`sqlite3 data/market.db ".backup data/backup.db"` 명령으로 스냅샷을 만든 뒤 백업하세요.
백업 파일은 서버 밖(예: Google Drive)에도 주기적으로 복사해 두는 것이 좋습니다.

## PG(결제) 연동 시 필요한 준비

실제 결제를 붙이려면 코드보다 사업 준비가 먼저입니다.

1. **사업자등록**: 결제 계약 주체가 될 사업자(협회 또는 법인/개인사업자)를 정합니다.
2. **통신판매업 신고**: 온라인으로 재화·용역을 판매하면 관할 지자체 신고가 필요합니다.
3. **PG 계약·심사**: 토스페이먼츠, KG이니시스, 나이스페이 등 PG사에 가맹 신청을 합니다.
   사업자등록증, 통장 사본, 판매 상품 설명, 웹사이트(도메인)가 필요하고 심사에 며칠 걸릴 수 있습니다.
4. **안전거래(에스크로)**: 플랫폼이 구매자 돈을 직접 보관하면 안 됩니다.
   PG사의 에스크로/안전결제 상품을 계약해, 배송·거래 확인 후 판매자에게 정산되는 구조로 붙입니다.
5. **약관·개인정보처리방침**: 이용약관, 개인정보처리방침, 환불·취소 정책을 사이트에 게시합니다.
6. 심사가 끝나 키를 받으면 `PG_PROVIDER`, `PG_CLIENT_KEY`, `PG_SECRET_KEY` 환경변수를 설정하고,
   결제 승인·취소·정산 웹훅을 서버에 추가 구현합니다. 비밀 키는 환경변수로만 관리하세요.

## 폴더 구조

```text
dongne-market-service/
├── server.py          # 서버 전체 (API + 정적 파일 + SQLite)
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js         # 모바일 우선 SPA
├── data/              # 실행 시 market.db 생성
├── uploads/           # 업로드 사진 저장
├── deploy/            # systemd·Caddy·Nginx 예시
└── README.md
```
