# NestJS와 Python AI Engine 전환

## 실행과 소유권

Next.js의 서버 라우트와 Tauri IPC는 동일한 NestJS 주소를 사용한다. 개발 기본 포트는 8080, 앱은 43128이다. NestJS가 Python 전용 루프백 포트를 할당하고 양방향으로 서로 다른 임시 토큰을 발급한다. 공개 API 키로 내부 데이터 API를 호출할 수 없다. Python에는 DB 연결 문자열을 넘기지 않는다. DB 연결은 로컬 PostgreSQL을 사용하며 Docker의 호스트 포트 게시 범위는 별도 점검한다.

| 구분 | 구현 |
| --- | --- |
| 일반 API | [세션과 메시지](../server/src/resources/sessions/sessions.controller.ts), [스킬](../server/src/resources/skills/), [MCP 권한](../server/src/resources/mcp/), [지식](../server/src/resources/knowledge/), [데이터셋·학습](../server/src/resources/training/), [DB 탐색과 변경](../server/src/resources/database-explorer/database-explorer.controller.ts) |
| 데이터 | [Prisma](../server/prisma/schema.prisma), [트랜잭션](../server/src/core/database/database.service.ts), [AI 작업별 파라미터 쿼리](../server/src/resources/internal/operations.json) |
| 추론 | [엔진 실행과 스트리밍](../server/src/resources/engine/engine.service.ts), [Python 런타임](../ai/app/main.py), [내부 데이터 클라이언트](../ai/app/repositories/database.py) |
| 계약 | [기존 54개 경로와 메서드](../server/src/resources/engine/routes.txt), 인증된 GET /openapi, [통합 테스트](../server/tests/service.mjs) |

NestJS는 기존 API 키 인증을 유지한다. 웹과 데스크톱은 [AuthModule](../server/src/resources/auth/)에서 로컬 소유자 하나를 관리한다. [3_owner_login](../server/prisma/migrations/3_owner_login/migration.sql)으로 계정과 세션을 추가한다. GUI 요청은 Next.js 프록시에서, 파일 IPC 요청은 Tauri에서 NestJS 세션을 확인한다. Python이 모델 설정과 다운로드, MCP 연결 및 동기화, 데이터셋 처리, 학습 실행, 요약과 기억 판단, 지식·채팅 청킹 및 임베딩을 담당한다. 이 작업의 영속화는 NestJS가 수행한다. 기존 GUI의 세션 시작과 최종 기록 요청을 유지한다. 브라우저가 보내는 채팅은 Next.js가 기록하고, 무상태 호환 API는 자동 저장하지 않는다.

응답은 Node HTTP 스트림으로 전달한다. 연결이 닫히면 Python 요청을 중단한다. 명시적 중단은 먼저 pending 상태를 cancelled로 전환한 뒤 해당 엔진 태스크를 취소한다. 동일 종료 요청을 재전송해도 메시지는 중복 저장되지 않는다. failed의 부분 답변은 별도로 유지하며 완료된 답변만 채팅 색인과 요약에 사용한다. 취소된 턴에는 활동 기록만 보충할 수 있다. 진행 중 프로세스가 비정상 종료된 경우 명시적으로 취소하거나 다음 요청 시 10분이 지난 비활성 턴을 정리한다.

## 서버 코드 구조

[AppModule](../server/src/app.module.ts)이 기능별 모듈을 조합한다. [세션 모듈](../server/src/resources/sessions/)을 기준으로 컨트롤러는 경로와 HTTP 응답을, 서비스는 업무 규칙과 엔진 호출을, 리포지토리는 Prisma 및 SQL 트랜잭션을 담당한다. 각 모듈은 필요한 서비스만 내보낸다. 데이터베이스를 쓰지 않는 스트리밍 중계에는 별도 리포지토리가 없다.

- [DTO](../server/src/resources/sessions/dto/sessions.dto.ts)는 실행 시점에 검증할 수 있는 클래스로 정의한다. [공통 요청 검증](../server/src/common/validate-request.ts)은 기존 경로별 오류 코드를 유지한다. [빌드 설정](../server/build.mjs)은 NestJS의 생성자 주입과 Swagger에 필요한 타입 메타데이터를 번들에 포함한다.
- [InternalModule](../server/src/resources/internal/)은 Python이 호출하는 데이터 작업을 관리한다. [GatewayModule](../server/src/resources/gateway/)은 기능별 라우트 뒤에 등록하고 허용된 AI 요청만 Python에 전달한다. 모델별 요청 본문은 Python이 검증한다.

## 설치와 마이그레이션

Node 24, Python 3.12, PostgreSQL과 vector 확장 설치 권한이 필요하다. GUI 의존성을 먼저 설치하고 저장소 루트에서 실행한다. 환경 파일은 신뢰하는 로컬 파일만 사용한다.

```sh
export PATH="$PWD/gui/node_modules/node/bin:$PATH"
npm ci --prefix server
npm run build --prefix server
set -a
source ./.env
set +a
cd server
npx --no-install prisma validate
npx --no-install prisma migrate status
```

모든 마이그레이션은 [server/prisma/migrations](../server/prisma/migrations)에서 관리한다. SQLx 0001~0011은 [0_legacy](../server/prisma/migrations/0_legacy/migration.sql)에, 0012는 [1_knowledge](../server/prisma/migrations/1_knowledge/migration.sql)에 포함되어 있다. [2_vector](../server/prisma/migrations/2_vector/migration.sql)는 pgvector 확장과 생성 열을 추가한다. 새 변경은 별도 Prisma 마이그레이션으로 추가한다.

기존 SQLx 체크섬은 각 버전의 원본 파일 기준이다. 0001의 Prisma 기준 SQL에는 스키마 생성 시 `IF NOT EXISTS`가 추가됐다. 원본 대조가 필요하면 저장소 루트에서 `git show 7173402:migrations/0001_agent_registry.sql | shasum -a 384`처럼 통합 전 커밋의 파일을 확인한다. 전체 원본은 `git archive 7173402 migrations`로 읽을 수 있다.

Prisma CLI 설정은 mac_ai 스키마를 지정한다. 서버 시작 시 자동 마이그레이션을 수행하지 않는다. 이미 전환된 DB에서 기준 이력을 다시 등록하지 않는다. 새 빈 DB에서는 `npx --no-install prisma migrate deploy`를 실행한다. 백업을 복원한 별도 DB에서 먼저 검증한다.

1. 기존 DB는 pg_dump -Fc로 백업하고 별도 DB에 복원한다. public._sqlx_migrations의 성공 상태와 각 원본 SQL의 SHA-384, 전체 테이블의 행 수 및 정렬된 행 해시를 대조한다.
2. 기존 0001~0011을 빈 DB에 적용한 결과와 원본의 pg_dump -s -n mac_ai --no-owner --no-privileges를 비교한다. 타입, 뷰, 제약 조건, 인덱스, 함수, 트리거가 다르면 중단한다.
3. 0011까지만 적용된 DB에서 위 비교가 일치하고 Prisma 이력이 없을 때만 `npx --no-install prisma migrate resolve --applied 0_legacy`로 기준을 등록한다. 기존 DB에 기준 SQL을 재실행하지 않는다. 이미 0012가 적용된 다른 DB는 이 순서를 그대로 실행하지 말고 별도로 0012까지 대조한다.
4. `npx --no-install prisma migrate deploy`로 1_knowledge와 2_vector를 적용한다. status, SQLx 이력, 원래 컬럼만 투영한 모든 기존 행, 벡터의 real[] 역변환과 검색 결과를 확인한다. Prisma에서 생성 열과 부분 인덱스를 자동 수정하지 않는다.
5. 루트에서 `npm start --prefix server`로 실행한다. 데스크톱은 별도 서비스 없이 gui에서 `npm run desktop:dev` 또는 `npm run desktop:build`를 사용한다. GET /health는 NestJS 생존 확인, 인증된 GET /ready는 Python과 DB 및 Ollama를 검사한다.

기존 real[]에서 public.vector를 생성하는 저장 열을 추가했다. 원본 배열과 기존 인덱스를 보존하고 모델 키와 차원으로 필터링한 뒤 코사인 거리로 정렬한다. 기존 2560차원 자료와 여러 모델을 함께 지원하기 위해 근사 벡터 인덱스는 생성하지 않았다. 저장 공간과 검색 시간이 데이터 규모에 따라 늘어날 수 있다.

## 검증과 롤백

2026-12-24에 PostgreSQL 15.4와 vector 0.5.1에서 복원본과 신규 DB의 최종 스키마가 일치했다. 실제 DB의 전환 전 20개 테이블 251행과 34개 벡터가 보존되었다. 이전 SQLx 이력 11건에 0012가 추가되고 Prisma 이력 3건이 기록됐다. 백업은 저장소 루트의 `.migration-backups/before-nest-20261224-092159.dump`이며 SHA-256은 `31a9921aacced86d304039ce205a53fced2577f27ad7c01e38c43d176451ef92`이다.

통합 테스트는 임시 DB와 별도 AI_DATA_DIR를 사용하는 **폐기 가능한 인스턴스**에 한해 실행한다. 데이터셋 파일과 버전이 남는다. 전용 서버와 같은 AI_API_PORT, AI_API_KEY를 설정한 뒤 루트에서 실행한다.

```sh
MAC_AI_LIVE_TEST=1 node server/tests/service.mjs
MAC_AI_LIVE_TEST=1 ai/.venv/bin/python -m pytest ai/tests/test_live_database.py
```

롤백은 쓰기 중지 후 현재 DB와 로컬 학습 파일을 먼저 보존한다. 이전 코드 74c0f33을 별도 작업 경로에 준비하고 백업을 **새 DB**에 pg_restore --exit-on-error --single-transaction으로 복원한다. 행 해시와 SQLx 이력을 비교하고 백업 이후 생성된 대화와 문서의 이관 방침을 결정한다. 개발 및 앱 설정의 DATABASE_URL을 검증한 복원 DB로 변경한 뒤 이전 버전을 실행한다. 기존 DB와 Prisma 이력은 그대로 둔다. 이전 Python은 실행 시 0012를 적용할 수 있다.

참조 문서는 [NestJS Prisma](https://docs.nestjs.com/recipes/prisma), [Prisma 기준 이력](https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining), [pgvector](https://github.com/pgvector/pgvector), [Tauri 리소스](https://v2.tauri.app/develop/resources/)다.
