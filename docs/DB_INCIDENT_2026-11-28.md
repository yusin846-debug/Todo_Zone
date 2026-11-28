# TO-DO ZONE DB 장애 조사 — 2026-11-28

## 결론

2026-11-28 10:04:47 KST에 운영 주소의 `GET /api/auth/session`이 HTTP 503을 반환했다. 장애는 현재도 재현되지만, 운영 DB 토큰을 읽을 수 없어 Turso 접속 실패의 정확한 원인은 아직 확정하지 못했다. 운영 DB 쓰기, 마이그레이션, 토큰 교체, Production 재배포는 실행하지 않았다.

## 확인한 증거

| 항목 | 결과 |
|---|---|
| 소스 | `yusin846-debug/Todo_Zone`, main `3f0827783932897b0fe1c788c1e3cb13857fc794` |
| 운영 배포 | `dpl_U5ydNSZXAQGUtnqhx2nkRoUBnAWD`, READY, 같은 커밋 |
| 주소 | https://todozone-seven.vercel.app |
| 실제 API | `/api/auth/session` → 503, `INTERNAL`, `서버 설정을 확인해 주세요.` |
| 필수 환경 변수 | `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `AUTH_PASSWORD_HASH`, `AUTH_SESSION_SECRET` 모두 Production에 등록 |
| 값 검증 범위 | DB URL의 libsql 접두사·주변 공백 없음 확인. Secret인 DB 토큰·앱 인증 키의 실제 값 및 유효성은 확인하지 못함 |
| 환경 변수 갱신 시점 | 필수 4개 모두 현재 배포보다 앞서 등록·수정됨. 단순한 등록 누락/최근 변경 미배포 정황은 없음 |
| 배포 설정 | 루트 `vercel.json`: `npm run build`, `frontend/dist`, `/api/*` → `/api`, 함수 최대 60초 |
| 실제 빌드 로그 | 저장소 루트에서 shared → frontend 빌드. 성공 상태. 빌드에서 DB 마이그레이션을 실행하지 않음 |
| 과거 로그 | 11월 27일 로그 조회는 Hobby 1시간 보관 제한으로 거부됨 |
| 현재 로그 | 최근 범위 조회에서도 앱 로그가 없음. 기존 초기화 catch에 로깅이 없어 원인 증거를 얻지 못함 |

## 실패 지점과 후보

기존 `api/index.ts`의 503 응답은 다음 초기화 과정의 catch에서 나온다:

1. 앱 인증 환경 변수 형식 검증
2. DB URL/토큰 유무 검증
3. libSQL 클라이언트 생성 및 `PRAGMA foreign_keys = ON`으로 최초 DB 요청
4. Express 앱 생성

이 과정은 `openDb(..., false)`를 사용하며 앱 테이블을 조회하지 않는다. 따라서 **현재 관측된 초기화 503을 스키마 불일치로 설명할 직접 증거는 없다.** 스키마 불일치는 연결 복구 후 별도로 존재할 수 있다.

| 후보 | 현재 판단 |
|---|---|
| 환경 변수 등록 자체 누락 | 4개 모두 Production에 존재하므로 가능성을 낮춤. 실제 Secret 내용/배포 런타임 값은 미검증 |
| 앱 인증 키 형식 오류 | 검증 불가. `deploymentAuth`도 동일한 503으로 처리하므로 후보에 포함 |
| Turso 토큰 만료/폐기/대상 DB 불일치/권한 | 후보. 만료일이나 401/403 증거를 확보하지 못했으므로 만료로 단정 불가 |
| Turso 연결 장애/DB 중지/네트워크 | 후보. 운영 실행 환경에서 인증된 SELECT 1 결과 미확인 |
| 스키마 불일치 | 초기화 503의 직접 원인으로는 우선순위가 낮음. 운영 마이그레이션 이력 미확인 |
| 빌드 실패/배포와 main 불일치 | 확인한 배포에서는 배제. 빌드 성공은 DB 연결 보증이 아님 |

## 패치

- 초기화 및 요청 실패를 설정·DB 인증·연결·스키마 오류로 분류하고, 비밀/SQL/개인 데이터가 없는 구조화 로그를 남김.
- 실패한 DB 클라이언트를 닫고 초기화 Promise를 재시도 가능하게 유지. 동시 초기화는 공유하고 쓰기는 자동 재시도하지 않음.
- health에서 실제 연결과 테이블/열 검사. 기존 인증 보호 유지.
- Agent 요청의 자동 CREATE TABLE을 읽기 전용 스키마 검사로 변경. 누락은 명시적 오류로 드러내고 0008 마이그레이션으로 준비.
- `db:diagnose`: SELECT만으로 연결·스키마·9개 마이그레이션 이력 검사, 토큰 만료 참고 상태, 10초 제한, 비밀 출력 없음.
- `db:migrate:remote`: URL/토큰 누락 시 중단하여 로컬 SQLite를 실수로 마이그레이션하는 문제 방지. 기존 SQL 파일과 운영 데이터는 변경하지 않음.
- Preview에서 확인한 Vercel TypeScript 7 임시 tsconfig의 Node 타입 탐색 오류(`TS2688`)를 명시적 `typeRoots`로 보정. 같은 임시 설정으로 로컬 재현 후 회귀 테스트 추가.
- 초기 패치의 Preview 점검 중 발견한 `res.set is not a function`을 수정. Express 초기화 전의 Vercel 응답에 네이티브 `setHeader`를 사용하며 Express 확장 메서드가 없는 응답 객체로도 검증.

## 검증과 남은 확인

기존 테스트 145건이 수정 전 통과했다. 새 회귀 테스트는 원인 분류/비밀 비노출, 초기화 실패 후 재시도 및 동시성, 클라이언트 정리, health의 거짓 정상 방지, 인증 유지, Agent 요청의 스키마 무변경을 다룬다. 로컬 임시 SQLite에서 0001까지의 스키마에 기존 Project와 Todo/Done Card를 넣고 전체 마이그레이션을 적용한 뒤 재실행해 데이터·외래키·초기 항목·이력 보존을 확인한다.

| 실행한 검사 | 결과 |
|---|---|
| `npm test` | 178건 통과: backend 98, frontend 80. 신규 회귀 33건 |
| `npm run typecheck` | 모든 workspace 통과 |
| `npm run build` | shared + frontend 프로덕션 빌드 통과 |
| `npx tsc -p tsconfig.json` | Vercel 서버용 TS import 변환을 포함한 컴파일 통과 |
| `git diff --check` | 통과 |

기존 backend 테스트에서도 관측된 MaxListeners 경고와 frontend 번들 500 kB 초과 경고는 남아 있다. 이번 DB 변경의 실패는 아니다.

운영 Turso 직접 연결, 토큰 만료/폐기 상태, 실제 스키마/마이그레이션 이력, 쓰기 권한, HTTP 원격 트랜잭션 동작은 미검증이다. 로컬 마이그레이션 통과가 운영 데이터 전체의 안전을 보증하지는 않는다.

다음 확인은 [배포 문서의 진단 절차](DEPLOYMENT.md#db-장애-진단)에 따라 권한 있는 환경에서 `npm run db:diagnose -w backend`를 실행하는 것이다. 결과에 따라 환경 변수/토큰/연결 문제를 먼저 해결하고, 스키마 문제일 때만 대상과 백업을 확인한 후 누락 마이그레이션을 적용한다. 패치 적용 후에도 Production에서 별도 확인이 필요하다.
