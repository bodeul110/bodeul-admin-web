# Next.js 관리자 서버 전환 기록

현재 구성 대조: 2026-10-29. 날짜가 붙은 검증 결과는 당시 이력을 유지한다. 개발은 `dev`·Preview, 운영은 `master`·Production이며 접속 주소와 남은 게이트는 [환경 기준](dev-production.md)을 따른다.

## 작업 목적

관리자 브라우저가 DB 자격 증명을 보유하거나 기존 Node API를 경유하지 않도록, 관리자 인증·인가와 PostgreSQL 접근을 Vercel Next.js 서버 경계로 옮긴다.

## 선택한 방식

- React 화면은 유지하고 Next.js App Router를 기본 실행·빌드 경로로 사용한다.
- 병원 가이드, 동행 배정, 매니저 심사, 역할 관리, 긴급 접근, 감사 조회를 Next.js server route로 운영한다.
- Firebase Admin SDK가 ID token의 서명, 발급자, audience, 만료를 검증한다.
- Firebase Admin SDK와 `jwks-rsa`·`jose`는 Next.js 서버 번들에 포함한다. `require(esm)` 비활성 런타임에서 발생한 SDK 로딩 오류를 해결하되 패키지 버전·App Check 검증은 유지한다. 빌드 후 제한된 Node 조건의 관리자 API smoke로 검사한다.
- reCAPTCHA Enterprise App Check token을 `X-Firebase-AppCheck` 헤더로 받고 Firebase Admin SDK와 정확한 Web App ID로 검증한다.
- App Check는 `off`·`observe`·`enforce`를 분리하고 VALID 요청 확인 전에는 `observe`까지만 사용한다.
- PostgreSQL `app_users.firebase_uid`의 역할이 `ADMIN`이고 `admin_role_assignments`의 세부 역할이 활성 상태일 때만 요청을 허용한다.
- `SUPER_ADMIN`, `OPERATIONS`, `DEVELOPER` 권한을 서버에서 분리하고 세부 역할이 없으면 실패하도록 닫는다.
- 매니저 증빙 원본은 서버에서만 읽는다. 지정된 개발 심사는 [배포 한정 전용 연결](preview-manager-review.md)을, 기존 경로는 Firebase Admin SDK를 사용한다. 서버는 metadata와 magic bytes를 함께 확인하고 JPEG·PNG·WebP만 `sharp`로 디코딩해 실제 워터마크가 포함된 WebP 파생본으로 다시 만든 뒤 파생본만 브라우저에 inline 응답한다.
- PDF 객체 그래프를 안전하게 제거할 격리 래스터화 런타임이 현재 Vercel 구성에 없으므로 PDF 미리보기는 fail-closed한다. PDF 페이지를 `copyPages`로 새 문서에 복사하거나 원본 bytes를 iframe에 전달하지 않는다.
- 원문 확인 사유는 UTF-8 JSON 본문으로 전달하고, 성공·거부·실패 결과를 PostgreSQL 감사 기록에 구분한다. 감사 기록에 실패하면 파생본 bytes와 증거 token을 반환하지 않는다.
- 미리보기마다 actor·매니저·문서 종류·Storage 경로 HMAC digest·객체 generation·원본 SHA-256 digest·원본 content type·`managerDocumentUpdatedAt` canonical revision·10분 만료를 서버 HMAC으로 서명한 불투명 증거 token을 발급한다. 브라우저는 내용을 해석하지 않고 현재 canonical 자격 증빙(`license` 또는 `nursingLicense`) token 하나를 승인 요청에 그대로 보낸다.
- 승인 서버는 token 서명·범위·만료·revision과 generation 지정 읽기의 magic bytes·digest를 다시 확인한다. Firestore transaction에서도 상태가 `PENDING_REVIEW`이고 현재 revision과 문서 pointer HMAC이 증거와 같은 경우에만 승인한다. 성공 시 검증한 세대와 digest를 `managerDocumentApprovalEvidence` snapshot에 저장하고 revision을 `managerDocumentReviewedSubmissionRevision`으로 소비한다.
- Storage 객체는 create-only 세대 계약을 전제로 한다. 같은 경로의 최신 객체를 승인하는 것이 아니라 token에 결속된 특정 generation을 읽어 digest까지 일치한 객체만 승인하며, overwrite 또는 pointer 변경은 Rules에서 차단해야 한다.
- 서버는 JPEG, PNG, WebP 파생본만 반환하며 PDF, HTML, SVG, MIME 위장과 그 밖의 형식은 성공 감사 전에 거부하고 `415`와 `FAILED` 감사를 남긴다. 응답은 `nosniff`, 동일 출처 제한과 `sandbox; default-src 'none'` CSP를 사용하고, 대상 변경·모달 종료·화면 해제 시 Blob URL을 즉시 폐기한다.
- `OPERATIONS`와 일반 `SUPER_ADMIN` 심사 화면에는 파생본만 반환한다. `RAW_DOWNLOAD`는 향후 break-glass 원본 반출 경계로만 예약하며 현재 원본 다운로드 route는 제공하지 않는다.
- 원본 저장 경로와 Firebase Storage console URL은 브라우저에 노출하지 않는다.
- Vercel Functions는 Supabase transaction pooler 6543 포트와 `bodeul_admin_service`를 사용한다.
- Vercel Functions는 Supabase Tokyo와 같은 `hnd1` 단일 리전에서 실행한다.
- Supabase가 제공하는 공개 Root CA로 인증서와 호스트명을 검증하며 TLS 검증을 끄지 않는다.
- 쿼리는 이름 없는 parameterized query로 실행하고 pool 크기는 인스턴스당 1로 제한한다.
- 매니저 배정은 테이블 직접 쓰기 대신 예약 상태·version·역할을 검증하는 `assign_companion_session` 함수만 실행한다.
- 기존 Vite 빌드는 CI rollback 자산으로 유지하되 Firebase Hosting 배포 경로는 종료한다.

## 검토한 대안

| 대안 | 판단 |
| --- | --- |
| 브라우저에서 Supabase 직접 접근 | DB 접속 경계와 관리자 인가를 클라이언트에 맡기게 되어 제외 |
| Next.js가 기존 Node API를 호출 | 서버가 중복되고 종료 대상 Node 계약이 유지되어 제외 |
| Next.js가 Spring Core API를 호출 | 관리자·사용자 서버 경계가 다시 섞이므로 제외 |
| Vite를 한 번에 제거 | 전환 실패 시 관리자 운영 도구를 즉시 복구하기 어려워 제외 |

## 선택 이유

현재 MVP 규모에서는 개인정보가 거의 없는 병원 가이드 read model로 서버 경계, DB role, 배포 환경을 먼저 검증하는 것이 위험이 가장 낮다. UI 전면 재작성 없이 인증·인가·DB 연결만 실제 목표 구조로 옮길 수 있고, 문제가 생기면 검증된 Vite 산출물로 돌아갈 수 있다.

## 환경변수 경계

| 이름 | 위치 | 용도 |
| --- | --- | --- |
| `NEXT_PUBLIC_BODEUL_DEPLOYMENT_ENV` | 브라우저 | 빌드 설정이 `VERCEL_ENV`에서 자동 주입하는 배포 환경 표시값. 별도 수동 설정 불필요 |
| `NEXT_PUBLIC_FIREBASE_*` | 브라우저 | Firebase Web SDK 설정과 App Check provider 공개 스위치·site key |
| `NEXT_PUBLIC_BODEUL_DATA_BACKEND` | 브라우저 | 기본 `api`, rollback은 `firebase` |
| `NEXT_PUBLIC_BODEUL_API_BASE_URL` | 브라우저 | 비우면 동일 출처, 과거 Node 비교 시에만 외부 URL |
| `FIREBASE_PROJECT_ID` | 서버 | Firebase ID token audience 검증 |
| `FIREBASE_STORAGE_BUCKET` | 서버 | 매니저 증빙 원본을 읽는 Storage bucket |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | 서버 | Firestore·Storage 중계 route 전용 자격 증명 |
| `MANAGER_LIST_AUTH_MODE` | 서버 | 기본 `legacy`. `vercel-oidc`는 개발 Preview/dev의 심사 목록 GET만 전용 WIF 읽기 계정으로 연결하며 공용 credential로 우회하지 않음 |
| `ADMIN_DATABASE_URL` | 서버 | 관리자 최소 권한 PostgreSQL 연결. 제한된 조회와 허용된 업무 함수 호출에 사용 |
| `ADMIN_BANK_TRANSFER_WRITES_ENABLED` | 서버 | 기본 `false`. V23 적용 후 로컬 개발·Vercel Preview에서만 `true`로 결제 상태 기록을 허용하며 Production은 거부 |
| `ADMIN_APP_CHECK_MODE` | 서버 | `off`, `observe`, `enforce` 전환 |
| `MANAGER_REVIEW_TARGET_SHA256` | 서버 | 개발 Preview의 `dev`에서만 지정하는 심사 대상 UID 해시. 미지정 Preview는 서류 열람·심사 저장을 차단한다. |
| `MANAGER_REVIEW_OUTBOX_HMAC_KEY` | 서버 | 매니저 심사 outbox, Storage 경로 digest와 10분 문서 증거 token 서명용 32바이트 이상 난수 키. Preview와 Production은 서로 다른 값을 사용 |
| `ADMIN_MFA_MODE` | 서버 | 관리자 다중 인증 관찰·강제 전환 |
| `ADMIN_MFA_ENFORCE_READY` | 서버 | 전 관리자 MFA 등록·복구 확인 뒤 강제 전환을 명시 승인 |
| `FIREBASE_APPCHECK_ALLOWED_APP_IDS` | 서버 | 현재 배포 환경이 신뢰하는 Firebase Web App ID |

Firebase ID token 검증 자체는 프로젝트 ID만으로 수행한다. 개발 심사 목록 GET에는 키 없는 Vercel OIDC/WIF 전용 reader를 구현했다. 활성화·실제 조회 확인과 IAM 제한은 [전용 reader 운영 기준](manager-list-dev-reader.md)을 따른다. 이 경로는 Firestore 읽기만 수행하고 기존 outbox 재처리를 건너뛰되 PostgreSQL 조회 감사는 유지한다. 다른 route, Production과 `legacy` 모드는 이 변경으로 인증 권한을 얻지 않는다.

기존 Firestore·Storage 중계 route의 서비스 계정 JSON은 브라우저와 저장소에 노출하지 않고 Preview와 Production을 분리한다. 매니저 심사 POST와 legacy 목록의 outbox 재처리는 `users` 심사 상태와 `adminAuditOutbox`를 변경하므로 별도 Firestore 쓰기 권한이 필요하고, 증빙 원본은 Storage 객체 조회 권한이 필요하다. Admin SDK는 Rules를 우회하므로 목록용 읽기 계정에 이 권한을 함께 주지 않는다. 목록 복구를 심사 승인·서류 열람 활성화로 간주하지 않는다.

## 사이트 배포 환경 표시

로그인, 세션 확인, 2차 인증과 로그인 후 화면의 상단에 배포 환경을 항상 표시한다. 색상과 함께 한국어 이름을 사용하며 스크롤 중에도 표시를 유지한다.

| 빌드 시 배포 정보 | 표시 |
| --- | --- |
| `VERCEL_ENV=production` | 운영 환경 / 운영 배포 · Production |
| `VERCEL_ENV=preview` | 개발 환경 / 미리보기 배포 · Preview |
| `VERCEL_ENV=development`, 또는 배포 정보 없는 개발 서버 | 개발 환경 / 로컬 실행 · Local |
| 배포 정보 없는 최적화된 빌드, 지원하지 않는 값 | 환경 확인 필요 |

- 작업 목적: 개발용 관리자 계정으로 운영 사이트에 접속하거나 다른 환경에서 작업하는 혼동을 줄인다.
- 선택한 방식: Next.js와 Vite 빌드 설정에서 Vercel의 배포 정보를 공개 표시값으로만 주입한다. 프로젝트 ID, 계정, DB 주소나 인증 정보는 표시하지 않는다.
- 대안과 선택 이유: URL·브랜치명 추정이나 `NODE_ENV=production` 판별은 Preview의 최적화 빌드를 운영으로 오인할 수 있어 제외했다. 현재 단일 Vercel 프로젝트의 Production·Preview 구분을 그대로 사용하므로 별도 환경변수 수동 관리가 필요 없다.
- 리스크: 이 표시는 **웹 빌드의 배포 환경**이며 DB·Firebase 연결 대상, 연결 성공이나 권한을 검증하는 장치가 아니다. 인증·인가와 환경별 자격 증명 분리는 기존 서버 경계를 유지한다. 시스템 환경변수 노출이 꺼져 있으면 확인 필요로 표시한다. 빌드 후 별칭만 옮기는 승격은 표시값을 바꾸지 않으므로 대상 환경으로 다시 빌드·배포한다.

기준: [Vercel 시스템 환경변수](https://vercel.com/docs/environment-variables/system-environment-variables), [Next.js 빌드 환경변수](https://nextjs.org/docs/app/api-reference/config/next-config-js/env).

### 2026-09-21 반영과 검증 범위

- [PR #64](https://github.com/bodeul110/bodeul-admin-web/pull/64)를 `f1ab197`로 병합했다. 해당 commit의 Build·CodeQL과 Vercel Production 배포가 성공했다.
- 실제 Preview 로그인 화면의 `개발 환경`과 Production 로그인 화면의 `운영 환경`을 확인했다. 로컬 컴포넌트 검증에서는 로그인·세션 확인·2차 인증·로그인 후 셸과 모바일/스크롤 표시를 확인했다.
- 이 검증에서 실제 운영 관리자 로그인이나 DB 조회·심사 흐름을 수행한 것은 아니다. 환경 표시 때문에 DB·Firebase 설정, 관리자 권한이나 App Check 모드를 변경하지 않았다.
- 시험 명령과 배포 근거는 [환경 표시 검증 기록](https://github.com/bodeul110/bodeul-platform/blob/master/docs/reports/admin-web-environment-display-2026-09-21.md), 현재 운영 준비 상태는 [관리자 웹 환경 기준](https://github.com/bodeul110/bodeul-platform/blob/master/docs/operations/admin-web-environments.md)에 둔다.

## 관리자 역할과 서버 route

### 로그인 세션의 권한 기준

- 작업 목적: Firebase Auth 로그인 뒤 Firestore `users` 문서를 먼저 요구하던 검사를 제거해 PostgreSQL만 사용하는 신규 관리자가 서버 인가에 도달하지 못하는 문제를 바로잡는다.
- 선택한 방식: 로그인과 세션 복원은 `GET /admin/access-context`가 성공한 뒤에만 관리자 화면을 연다. 서버는 기존 Firebase ID token·MFA·App Check와 PostgreSQL `app_users.ADMIN`·활성 세부 역할 검사를 그대로 수행한다.
- 대안: Firestore에도 관리자 문서를 복제하면 당장의 오류는 피할 수 있으나, 권한 등록·회수 기준을 두 저장소에 나누게 되어 제외했다.
- 선택 이유: 현재 관리자 서버가 PostgreSQL의 역할을 권한 기준으로 사용하므로 클라이언트도 동일한 결과만 사용한다. 표시 이름은 권한과 관계없는 Firebase Auth `displayName`을 쓰며 없으면 `관리자`로 표시한다.
- 리스크: Firestore에만 ADMIN이 등록된 계정은 계속 거부된다. 서버 장애도 허용하지 않는다. 최초 계정의 MFA 등록과 PostgreSQL 역할 부여는 별도 절차이며 이 코드 수정이 권한을 생성하거나 MFA 강제 모드를 바꾸지는 않는다.
- 확인 범위: 사용자 문서 없는 세션, 서버 인가 대기·실패 전파, 이름 기본값과 권한별 안내를 단위 테스트한다. 실제 운영 관리자 로그인 완료 여부는 별도로 기록한다.

9월 27일에는 운영 DB 전용 로그인·TLS·조회·직접 쓰기 차단을 확인하고 Production 환경변수를 등록했다. 이메일 인증·TOTP가 확인된 최초 관리자에게 명시 승인으로 PostgreSQL `ADMIN`과 `SUPER_ADMIN`을 부여했으며 역할 변경 감사 1건을 남겼다. 사용자가 2차 인증 후 대시보드 진입을 확인했다. 전체 MFA·App Check 강제나 운영 심사·배정·결제 성공을 함께 검증한 것은 아니다. 세부 증거는 [분리 실행 기록](https://github.com/bodeul110/bodeul-platform/blob/master/docs/reports/dev-production-separation-2026-09-27.md)에 둔다.

| 역할 | 허용 범위 |
| --- | --- |
| `SUPER_ADMIN` | 역할 변경·회수, 긴급 접근 승인·회수, 운영·심사, 감사 조회 |
| `OPERATIONS` | 운영 조회·처리, 매니저 심사, 사유가 기록되는 원문 미리보기 |
| `DEVELOPER` | 개인정보가 없는 진단 정보만 허용하며 운영·심사·원문 접근은 거부 |

| Route | 최소 권한 | 감사 |
| --- | --- | --- |
| `GET /admin/access-context` | 활성 세부 역할 | 현재 역할과 권한만 반환 |
| `GET /admin/hospital-guides` | `SUPER_ADMIN`, `OPERATIONS` | 운영 데이터 조회, `DEVELOPER`는 거부 |
| `GET /admin/appointments/operations` | `SUPER_ADMIN`, `OPERATIONS` | [예약·동행 목록](appointment-operations.md) 조회 감사, 반환 건수만 메타데이터에 기록 |
| `POST /admin/members` | `SUPER_ADMIN`, `OPERATIONS` | [회원 목록과 최근 예약](member-management.md) 읽기 전용 조회. 검색어와 회원 키는 본문으로만 전송하고 감사 메타데이터에는 반환 건수만 기록 |
| `GET/POST /admin/manager-reviews` | `SUPER_ADMIN`, `OPERATIONS` | 심사 변경 기록과 미전달 감사 outbox 최대 10건 재처리 |
| `POST /admin/manager-reviews/{id}/documents/{key}` | `SUPER_ADMIN`, `OPERATIONS` | UTF-8 JSON 본문에 10자 이상 확인 사유를 담고 보호 파생본·단기 증거 발급 기록 |
| `GET/PUT/DELETE /admin/role-assignments` | `SUPER_ADMIN` | 역할 변경·회수 기록 |
| `POST/DELETE /admin/break-glass` | `SUPER_ADMIN` | 2인 승인과 최대 60분 유효기간 기록 |
| `GET /admin/audits` | `SUPER_ADMIN` | 최근 관리자 접근 기록 조회 |
| `GET /admin/appointments/{id}/payment` | `SUPER_ADMIN`, `OPERATIONS` | 입금 대조 상세·최근 20개 이력과 `RAW_VIEW` 감사 |
| `PATCH /admin/appointments/{id}/payment` | `SUPER_ADMIN`, `OPERATIONS`, Preview 쓰기 허용 | V22 상태 변경·`UPDATE` 감사와 V23 재조회·`RAW_VIEW`를 같은 트랜잭션으로 처리 |

브라우저의 `ADMIN` 역할만으로 Firestore와 Storage에 직접 접근하는 경로는 허용하지 않는다. 관리자 기능은 세부 역할을 확인하는 Next.js 서버를 거쳐야 한다.
역할 변경, 긴급 접근과 매니저 심사는 성공뿐 아니라 인증된 관리자의 권한 거부, 입력 거부와 저장 실패도 `DENIED` 또는 `FAILED`로 기록한다. 실패 감사에는 원문 입력이나 비밀값을 복제하지 않고 공개 오류 코드만 남기며, 감사 기록 자체가 실패하면 원 요청을 성공 처리하지 않는다.

## DB 권한

- login role: `bodeul_admin_service`
- group role: `bodeul_admin_runtime`
- connection limit: 5
- 애플리케이션 pool max: 1
- `bodeul.app_users`, `bodeul.hospital_guides`, `bodeul.appointment_requests`: `SELECT`
- `bodeul.search_appointment_by_public_code(uuid, text)`: `EXECUTE`. 내부에서 관리자 역할 확인, 분당 10회 제한, 해시 감사 기록과 정확 일치 조회를 함께 처리한다.
- 세션·리포트·후속 처리·배정 감사 테이블: `SELECT`
- `bodeul.assign_companion_session`: `EXECUTE`
- 결제 처리는 V22 `transition_appointment_bank_transfer_payment`와 V23 `get_admin_bank_transfer_payment`의 `EXECUTE`만 사용한다. 결제 원장·이력 테이블 직접 접근 권한은 추가하지 않는다.
- 테이블 `INSERT`, `UPDATE`, `DELETE`: 허용하지 않음

2026-07-18 개발 DB에서 함수가 `security definer`, `search_path=bodeul, pg_temp`로 고정된 것을 다시 확인했다. `bodeul_admin_runtime`만 실행할 수 있고 `bodeul_core_runtime`, `anon`, `authenticated`, `service_role`, `PUBLIC`은 실행할 수 없다. Supabase Security Advisor 경고도 0건이다.

DB password는 migration이나 문서에 넣지 않는다. 개발 DB role의 `LOGIN` 활성화와 비밀번호 회전은 Vercel Preview Sensitive 환경변수 반영과 같은 작업 단위로 수행한다. 2026-07-17에는 Preview 전용 자격 증명을 등록했고, 당시 production 관리자 role은 `NOLOGIN`, Production `ADMIN_DATABASE_URL`은 미등록 상태였다. 이 기록을 현재 DB 권한 검증으로 간주하지 않는다. 이후 상태는 [관리자 웹 환경 기준](https://github.com/bodeul110/bodeul-platform/blob/master/docs/operations/admin-web-environments.md)을 확인한다.

원격 PostgreSQL 연결은 [Supabase SSL configuration](https://supabase.com/docs/guides/platform/ssl-enforcement)에서 제공하는 `Supabase Root 2021 CA`를 사용한다. `rejectUnauthorized: false`나 인증서 검증 없는 연결은 허용하지 않는다.

## 검증 순서

```powershell
npm ci
npm run test
npm run lint
npm run build
npm run build:vite
```

Preview 배포 후:

1. Firebase ID token 없이 `/admin/hospital-guides` 호출: `401`
2. `observe`에서 App Check token 누락·위조·다른 Web App ID가 판정되지만 기존 인증 흐름은 유지되는지 확인
3. 유효한 일반 사용자 Firebase ID token: `403`
4. PostgreSQL `ADMIN` 역할과 정상 App Check token: `200`, `valid` 판정
5. `enforce` 후보에서 App Check token 누락·위조는 `401`, 다른 Web App ID는 `403`
6. 응답 `items`와 `limit`, 병원·진료과·단계 수 확인
7. 브라우저 bundle과 Vercel build log에 DB URL이나 token 원문이 노출되지 않았는지 확인

매니저 배정 API는 다음을 추가로 확인한다.

1. token 없음과 일반 사용자 token: 각각 `401`, `403`
2. 잘못된 UUID와 version: `400`
3. 존재하지 않는 예약: `404`
4. 예약 상태 또는 version 충돌: `409`, DB 변경 없음
5. `REQUESTED` 예약 성공: `201`, 예약 `MATCHED`, 세션 `READY`, 감사 이력 1건

관리자 역할·매니저 심사 API는 다음을 추가로 확인한다.

1. 세부 역할이 없는 `ADMIN`: 모든 관리자 route `403`
2. `DEVELOPER`: 매니저 목록·심사·원문과 역할 관리 `403`
3. `OPERATIONS`: 마스킹 목록과 심사 가능, 역할 관리 `403`
4. `DEVELOPER`: 병원 가이드 API와 메뉴도 거부·비표시
5. 보호 미리보기: 10자 미만 사유 `400`, 정상 요청은 워터마크 파생본·10분 증거 token과 감사 1건, 감사 실패 시 bytes 미반환
6. 승인: 현재 canonical 자격 증빙 token 한 개의 누락·중복·만료·서명 오류·다른 actor/매니저·현재 revision/generation/digest/pointer 불일치는 `409`, Firestore 변경 없음
7. 마지막 `SUPER_ADMIN` 회수와 자기 자신에 대한 긴급 승인: DB에서 거부
8. SMS 또는 TOTP가 등록된 관리자 계정: 이메일·비밀번호 뒤 2차 인증 UI를 완료하면 로그인 성공
9. `ADMIN_MFA_MODE=enforce`: `ADMIN_MFA_ENFORCE_READY=true`가 없으면 서버 설정 오류로 fail-closed, MFA claim 없는 ID token은 `401`

### 2026-07-17 Preview 검증 결과

- Preview deployment: `bodeul-admin-heyiu9xmh-wlsrjsals110.vercel.app`
- token 없음: `401 missing_authorization`
- PostgreSQL `PATIENT` 역할 token: `403 admin_role_required`
- PostgreSQL `ADMIN` 역할 token: `200`, 병원 가이드 1건과 `limit=50` 확인
- Supabase transaction pooler 연결: 공개 Root CA와 `rejectUnauthorized=true` 조합으로 성공
- 검증용 Firebase 사용자 2명과 `app_users` 임시 역할 행은 검증 직후 삭제
- `bodeul_admin_service`는 `SELECT` 전용 권한과 connection limit 5를 유지

### 2026-07-18 매니저 배정 API Preview 검증 결과

- Preview deployment: `bodeul-admin-web-git-codex-admin-companion-905d09-wlsrjsals110.vercel.app`
- Vercel Deployment Protection은 인증된 CLI로 통과하고 애플리케이션 응답을 별도로 확인했다.
- token 없음 `401`, PostgreSQL `PATIENT` 역할 `403`, `ADMIN`의 잘못된 입력 `400` 확인
- 이미 취소된 예약의 배정 요청은 `409 appointment_state_conflict`, DB 변경 없음
- 임시 `REQUESTED` 예약의 배정 요청은 `201`, 예약 `MATCHED`·version 1, 세션 `READY`, 감사 이력 1건 확인
- 임시 예약·세션·감사 이력은 검증 직후 역순 삭제했고 잔여 0건을 확인했다.
- Firebase ID token은 메모리와 표준입력에서만 처리하고 파일, PR, 명령 출력에 남기지 않았다.

## 예약 공개 코드 검색

- 경로: `POST /admin/appointments/public-code`, JSON 본문 `{ "publicCode": "BD-ABC123" }`
- 코드를 URL 쿼리에 넣지 않아 호스팅 접근 로그에 평문이 남는 범위를 줄인다.
- Firebase ID token, App Check와 PostgreSQL `ADMIN` 역할을 모두 확인한다.
- `BD-` + 영문 대문자·숫자 6자리의 정확 검색만 허용하며 부분 검색은 제공하지 않는다.
- 관리자별 최근 1분의 정상 검색을 10회로 제한하고 초과 시 `429 public_code_rate_limited`를 반환한다.
- DB 감사 기록에는 공개 코드 평문 대신 SHA-256 해시와 조회 결과만 저장한다.
- 검색 결과에 내부 예약 UUID를 함께 표시하지만 후속 변경·인가에는 계속 내부 UUID와 별도 권한 확인을 사용한다.

## Rollback

무통장입금 화면·API의 별도 적용 순서와 검증 범위는 [관리자 무통장입금 처리](admin-bank-transfer-payments.md)를 따른다. DB V23이 없는 환경에서 상세 조회를 사용하거나, Preview 확인 없이 결제 쓰기를 열지 않는다.

1. 서버 검증 오류가 있으면 `ADMIN_APP_CHECK_MODE=observe`로 내려 차단만 해제한다.
2. 서버 검증을 긴급 우회할 때만 `ADMIN_APP_CHECK_MODE=off`로 내린다.
3. reCAPTCHA Enterprise provider 또는 외부 스크립트가 문제면 `NEXT_PUBLIC_FIREBASE_APPCHECK_ENABLED=false`로 바꾸고 재배포해 브라우저 초기화 자체를 중단한다.
4. Vercel Preview 승격을 중단한다.
5. `npm run build:vite`로 rollback 산출물 생성이 가능한지 확인한다.
6. 브라우저 데이터 모드는 `VITE_BODEUL_DATA_BACKEND=firebase`를 사용한다.
7. 필요하면 `bodeul_admin_service`를 `NOLOGIN`으로 돌리고 Vercel `ADMIN_DATABASE_URL`을 제거한다.

## 리스크와 후속 작업

- 매니저 심사와 보호 미리보기의 서버 경유 코드는 구현됐지만 Preview 실제 계정·증빙으로 이미지 파생본, token 만료, 문서 교체 경쟁 조건과 승인 E2E를 검증하기 전에는 Production에 승격하지 않는다. PDF는 격리 rasterization 구성과 픽셀·페이지·메모리 한도를 검증하기 전까지 지원하지 않는다.
- Firestore·Storage Rules는 브라우저 `ADMIN` 접근을 닫는다. 이 Rules 배포와 관리자 웹 서버 환경변수 반영은 같은 출시 창에서 수행해 기능 공백을 피한다. Android의 기존 관리자 화면도 Firebase 직접 접근을 사용하므로, 해당 경로를 폐기하거나 서버 API로 이전했다는 증거 없이는 Rules를 운영에 배포하지 않는다.
- 관리자 MFA는 `observe`로 시작하고 모든 운영 관리자 등록과 재로그인 증거를 확인한 뒤 `enforce`로 전환한다.
- 심사 변경은 Firestore 변경과 같은 트랜잭션에 `adminAuditOutbox` PENDING 항목을 만든다. PostgreSQL 감사 성공 뒤 DELIVERED로 전환하며, 같은 작업 UUID 재시도와 심사 목록 조회 시 최대 10건을 재처리한다. 항목별 오류는 격리해 다른 감사와 심사 목록 조회를 막지 않으며, 실패 항목은 PENDING으로 남겨 다시 시도한다. 감사 함수의 8번째 `operation_id`와 partial unique index가 같은 작업의 중복 insert를 막는다. PENDING에는 재처리에 필요한 필드, 당시 관리자 역할, 현재 자격 증빙 증거 집합 digest와 서버 전용 HMAC-SHA256 키로 만든 결정적 `payloadHash`를 둬 역할 회수 뒤에도 원래 권한·문서 버전 맥락으로 감사할 수 있게 한다. HMAC 키가 없거나 32바이트보다 짧으면 Firestore 변경 전에 요청을 중단한다. 재처리할 때 원문으로 계산한 hash가 저장된 값과 다르면 해당 항목을 격리한다. DELIVERED 전환 때 사유·대상·actor·역할·증거 digest 등 원문 필드는 지운다. 이후 문서는 작업 UUID·payload hash·감사 ID·시각만 남기는 tombstone으로 사용하며 관리자 감사와 같은 1년 뒤 `expiresAt`을 기록한다. 따라서 같은 UUID의 다른 심사 내용은 Firestore 변경 전에 거부되고, 심사 원문은 장기간 중복 보관되지 않는다. 목록 조회 시 만료 tombstone을 최대 50건 정리하고, 장기간 관리자 접속이 없는 환경도 정리되도록 운영 전 Firestore TTL 정책을 같은 필드에 연결한다. HMAC 키는 비밀 저장소에서 주입하고 Preview와 Production에 서로 다른 값을 사용한다. 동일 UUID 재시도 계약을 보존하려면 키를 tombstone 보존 기간 동안 고정해야 하며, 교체가 필요하면 구 키 검증을 함께 지원하는 버전 전환을 먼저 배포한다.
- 9월 27일 운영 DB는 Pro·Healthy·V23이며 전용 로그인과 최초 관리자 진입까지 확인했다. 과거 V15·일시정지·`NOLOGIN` 기록은 당시 이력이다. 현재 연결 성공만으로 운영 배정·심사 업무를 완료 처리하지 않으며 성공·충돌·복구 흐름을 별도로 검증한다.
- token revocation 즉시 확인은 현재 범위가 아니다. 관리자 세션 만료와 위험 수준을 확인한 뒤 WIF 기반 자격 증명을 검토한다.
- App Check 클라이언트·custom backend 검증 코드는 반영했으며, 환경별 provider와 VALID 메트릭 검증은 [Issue #16](https://github.com/bodeul110/bodeul-admin-web/issues/16)에서 계속 추적한다.
- production Google Cloud/Firebase·Supabase 구성, Vercel 웹 배포, 최초 관리자 역할·TOTP 로그인은 실제 업무 흐름 검증과 구분한다. 연결·첫 로그인은 완료 근거로 기록하되, 남은 관리자 업무와 보안 강제·복구는 메인 저장소 #134의 출시 게이트로 유지한다.
- 공용 production 리소스의 초기 생성 근거는 [Production 인프라 구축 기록](https://github.com/bodeul110/bodeul-platform/blob/master/docs/reports/production-infrastructure-bootstrap-2026-07-17.md), 이후 상태는 [관리자 웹 환경 기준](https://github.com/bodeul110/bodeul-platform/blob/master/docs/operations/admin-web-environments.md)을 따른다.
