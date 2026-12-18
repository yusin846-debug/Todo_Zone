# 개인용 Vercel 배포

루트 저장소에 `vercel.json`과 `api/index.ts`가 있다. Vercel 프로젝트 Root Directory는 저장소 루트, 빌드는 `npm run build`, 출력은 `frontend/dist`다. 공통 패키지 `shared`를 JavaScript(`shared/dist`)로 먼저 빌드한 뒤 frontend를 만든다. API는 같은 도메인의 `/api/*`에서 실행된다. Git 자동 배포는 해당 프로젝트가 `main`에 연결되어 있어야 한다.

루트 `tsconfig.json`의 `rewriteRelativeImportExtensions`로 서버의 `.ts` import를 배포용 `.js` 경로로 변환한다. `@todo-zone/shared`의 런타임 export는 빌드된 `dist/index.js`, 타입 export는 `src/index.ts`다. Vercel에서 Build Command를 별도로 지정했다면 `npm run build`로 바꾸거나 override를 해제한다.

루트 `typeRoots`는 저장소의 `node_modules/@types`를 가리킨다. Vercel의 TypeScript 7 빌더는 임시 디렉터리의 tsconfig를 사용하므로 이를 생략하면 `TS2688`(Node 타입 누락)이 발생할 수 있다. API 초기화 실패 응답은 Express 진입 전이므로 네이티브 `setHeader`를 사용한다.

## 서버 환경 변수

Vercel Production에 아래 값을 등록한다. Preview는 별도 DB·인증 키를 사용하거나 미설정 상태로 둔다(미설정 시 API 503).

| 변수 | 값 |
|---|---|
| DATABASE_URL | Turso `libsql://...` 주소 |
| DATABASE_AUTH_TOKEN | 해당 DB 토큰 |
| AUTH_PASSWORD_HASH | scrypt 해시 |
| AUTH_SESSION_SECRET | 32자 이상의 랜덤 키 |

비밀 값에 `VITE_` 접두사를 붙이지 않는다. 저장소에 커밋하지 않는다. Vercel에서는 인증이 항상 필수다. 로컬에서 인증을 확인하려면 `AUTH_ENABLED=true`를 추가한다.

## 비밀번호 설정

PowerShell에서 아래 명령은 입력을 화면과 명령 기록에 표시하지 않는다. 해시·세션 키는 git 제외 파일 `backend/.env.auth`로 기록하며 기존 파일이 있으면 덮어쓰지 않는다.

```powershell
$credential = Get-Credential -UserName Yushin -Message '앱 로그인 비밀번호를 입력하세요 (12자 이상)'
$env:SETUP_PASSWORD = $credential.GetNetworkCredential().Password
npm.cmd run auth:setup -w backend
Remove-Item Env:SETUP_PASSWORD
```

생성된 파일의 두 값을 Vercel 환경 변수로 등록한다. 비밀번호 변경 시 새 해시와 키를 만들고 배포하면 기존 쿠키가 무효화된다. 채팅에 비밀 값을 보내지 않는다.

## DB 준비와 배포

1. Turso DB를 준비하고 DB 주소·토큰을 환경 변수에 설정한다.
2. 대상 DB와 백업/복구 지점을 확인하고, **배포 전에** 같은 DB를 대상으로 루트에서 `npm run db:migrate:remote -w backend`를 실행한다. 이 명령은 Turso URL·토큰이 없으면 중단하며 로컬 SQLite로 대체하지 않는다. 기존 Card는 빈 체크리스트로 유지된다. 마이그레이션은 이력 기준으로 재실행 가능하다. 이미 적용한 SQL이나 이력 테이블은 수정·삭제하지 않는다.
3. Vercel 환경 변수·Root Directory를 설정한 뒤 Git 푸시 또는 Redeploy한다.
4. 로그아웃 상태에서 개인 데이터 API가 401인지, 로그인 후 Card 저장·새로고침 유지·로그아웃이 동작하는지 확인한다.

서버리스 요청마다 마이그레이션을 실행하지 않는다. 환경 변수 누락은 API 503으로 처리한다. 로컬 DB 파일과 개인 데이터는 자동 업로드하지 않는다. 이 앱은 소유자 1명용이며 회원가입·다중 사용자 데이터 분리는 제공하지 않는다.

## DB 장애 진단

운영 대상의 `DATABASE_URL`과 `DATABASE_AUTH_TOKEN`이 안전하게 주입된 환경에서 아래 명령을 실행한다. 터미널 명령 인자·채팅·로그에 토큰을 넣지 않는다. Vercel의 Secret은 조회 API나 env pull에서 값을 받을 수 없을 수 있으므로, 반환되지 않았다는 이유만으로 누락으로 판단하지 않는다. Production과 Preview는 별도 설정이다.

```bash
npm run build -w shared
npm run db:diagnose -w backend
```

진단 명령은 SELECT만 실행한다. 연결 → 앱 테이블/열 → 9개 마이그레이션의 시각·해시를 확인하고, 10초 제한 후 연결을 닫는다. URL, 토큰, SQL 파라미터, Card 내용은 출력하지 않는다. 성공 시 종료 코드 0, 실패 시 1이다. 쓰기 권한·트랜잭션·전체 제약/인덱스의 동일성은 이 명령만으로 검증되지 않는다.

| 결과/증상 | 구분 및 확인 방법 | 다음 조치 |
|---|---|---|
| `DB_CONFIG_MISSING` | URL 또는 토큰이 없거나 공백 | 현재 배포의 Production 환경 변수 이름·대상 확인. 이 앱은 `DATABASE_*`를 사용하며 `TURSO_*` 별칭은 읽지 않는다 |
| `DB_CONFIG_INVALID` | 로컬 주소, 잘못된 URL, 주변 공백 등 | `libsql://` 주소와 토큰의 복사 오류 수정 |
| `AUTH_CONFIG_INVALID` (API) | 앱 비밀번호 해시/세션 키 설정 문제 | `AUTH_PASSWORD_HASH` 형식과 32자 이상 `AUTH_SESSION_SECRET` 확인. Turso 인증과 별개 |
| `DB_AUTH_FAILED` | DB가 401/403 또는 인증 오류를 반환 | 대상 DB·토큰 범위·폐기 여부·접근 정책 확인. 이 코드만으로 만료를 단정하지 않는다 |
| `DB_AUTH_EXPIRED` 또는 `tokenExpiry: expired` | 전자는 명시적 만료 오류, 후자는 JWT `exp`를 서명 검증 없이 읽은 참고 정보 | 같은 DB용 유효 토큰으로 연결 비교. `not_expired`도 폐기·권한 문제를 배제하지 못한다 |
| `DB_UNAVAILABLE` | DNS, 연결 끊김, 시간 초과, 5xx, 429 또는 DB 잠금 | Turso 상태·사용량/중지 여부와 해당 실행 환경의 네트워크 확인. 쓰기 요청을 자동 재전송하지 않는다 |
| `DB_SCHEMA_MISMATCH` | 연결 후 `no such table/column` 등 | 아래 읽기 전용 SQL과 마이그레이션 이력 비교. 백업 후 누락분만 적용 |
| `DB_MIGRATION_HISTORY_MISMATCH` (CLI) | 로컬 SQL의 시각·해시와 운영 이력이 불일치 | 올바른 DB/커밋인지 확인. 이력 행 삭제나 강제 재적용 금지 |
| `DB_PERMISSION_DENIED` | SQLite read-only 오류 | 애플리케이션 토큰의 쓰기 권한 확인. 진단용 read-only 토큰과 구분 |
| `INTERNAL` | 분류하지 못한 오류 | 이 코드만으로 DB 장애를 단정하지 않고 별도 조사 |

Turso 기본 토큰이 반드시 만료되는 것은 아니다. 토큰 생성 시 실제 만료 설정을 확인한다. [공식 토큰 문서](https://docs.turso.tech/cli/db/tokens/create).

권한 있는 Turso 콘솔에서 개별 확인할 때도 읽기만 한다:

```sql
SELECT 1;
PRAGMA table_info('cards');
PRAGMA table_info('projects');
PRAGMA table_info('areas');
PRAGMA table_info('auth_sessions');
PRAGMA table_info('auth_attempts');
PRAGMA table_info('agent_turns');
PRAGMA table_info('agent_limits');
SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at;
```

`SELECT 1` 실패면 스키마보다 연결/인증을 먼저 확인한다. 연결 성공 후 열 검사 실패면 스키마 문제다. `cards.checklist`는 0005, 로그인 테이블은 0006~0007, Agent 테이블은 0008에 해당한다. 빈 DB로 연결되어도 SELECT 1은 성공하므로 그 결과만으로 정상 판정하지 않는다.

API 오류는 `server_failure` 구조화 로그에 `phase`와 오류 코드를 남긴다. 원본 예외·SQL·개인 데이터는 기록하지 않는다. `/api/health`는 기존 소유자 인증을 통과한 뒤 실제 연결과 앱 테이블/열을 확인한다. `/api/auth/session`의 로그아웃 상태 200은 스키마 검사 결과가 아니며, 보호된 API의 401도 DB 정상 증거가 아니다. 오류 응답과 health는 `Cache-Control: no-store`다.

환경 변수를 바꾼 뒤에는 새 배포가 필요하다. 기존 배포 URL에는 변경이 소급 적용되지 않는다. [Vercel 공식 문서](https://vercel.com/docs/environment-variables). 빌드 성공/READY도 DB 연결 성공을 보증하지 않는다. 빌드와 API 요청에 운영 마이그레이션을 넣지 않는다.

로컬 SQLite 마이그레이션은 기존 `npm run db:migrate -w backend`를 사용한다. 운영 진단에 이 로컬 명령을 대신 사용하면 다른 DB를 확인할 수 있다.

## 세션

7일 만료, HttpOnly·Secure·SameSite=Strict 쿠키, DB 세션 폐기, 동일 출처 쓰기 검사. 로그인 시도는 DB에 공유되어 15분에 10회로 제한된다. 원격 Card·Project·Area 변경은 write transaction으로 처리한다.

## 청모 외부 연동 (D-101)

`npm run plan:key:setup -w backend`를 실행하면 git 제외 파일 `backend/.env.plan-integration`에 신규 무작위 키와 해시가 만들어진다. 기존 파일을 덮어쓰지 않는다. **해시만** Production의 `WEDDING_PLAN_API_KEY_HASH`에 민감 환경 변수로 등록하고 재배포한다. 키 원문은 승인된 비밀 저장소에 보관하고 채팅·명령 인자·URL·로그에 넣지 않는다. 환경 변수가 없으면 외부 API는 503을 반환한다. 키 교체 또는 제거 후 재배포하면 이전 키의 접근을 차단한다(기존 배포 URL은 별도로 보호하거나 비활성화한다). 소유자 비밀번호 변경은 위 비밀번호 설정 절차를 사용하고 `AUTH_PASSWORD_HASH`/`AUTH_SESSION_SECRET` 두 값을 교체한 뒤 재배포한다. 청모 키는 로그인 비밀번호와 독립적이다.

- `GET /api/plan/integration/meetings`: 청모 목록(라벨·날짜·시간·지역·상태·알려진 참석자만).
- `PUT /api/plan/integration/meetings`: JSON `{ "label": "예시 모임", "date": "2027-01-10", "time": "저녁", "status": "확정", "people": ["예시"], "region": "미정" }`. 기존 라벨은 전달한 필드만 변경, 새 라벨은 날짜·시간·상태 필수. 정확한 시간 미정이면 `미정`. 동일 라벨 재시도는 중복 생성하지 않는다. 모임 이외 준비·선물·기존 완료 명단은 수정할 수 없다.
- `Authorization: Bearer` 헤더로 키를 보낸다. GET/PUT 외 경로와 삭제는 지원하지 않는다. 잘못된 키는 401, 유효하지 않은 입력·충돌은 400, 환경 미설정은 503.
- 인증된 PUT에서만 독립적인 `wedding_plan_meetings` 테이블과 상태 동기화 테이블을 준비한다. 기존 DB 테이블을 삭제·재작성하지 않는다. 운영 연결·백업/복구 지점을 확인할 것. 이미 같은 날에 다른 일정이 있으면 그 날의 지역 이름은 유지된다(일자 단위 지역 표시).
- 토큰을 브라우저 세션 또는 읽기 전용 공유 토큰으로 사용하지 않는다. 외부 에이전트에 연결할 경우 해당 에이전트의 안전한 비밀 저장소를 사용하고 명시적 요청에만 쓰기를 수행한다. API 배포 자체가 ChatGPT 연결을 자동 생성하지 않는다.
