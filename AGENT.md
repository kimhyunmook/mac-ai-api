# mac-ai-api 아키텍처

NestJS가 인증, 서비스 API, Prisma 및 PostgreSQL을 관리한다. Python 3.12와 FastAPI는 독립 AI 엔진이며 데이터가 필요할 때 인증된 내부 작업을 호출한다. [전환과 롤백](docs/nest-migration.md)을 참고한다.

NestJS 코드는 [AppModule](server/src/app.module.ts) 아래 기능별 모듈로 나눈다. HTTP 요청과 DTO 검증은 Controller, 업무 규칙과 기능 간 조합은 Service, Prisma와 SQL 및 트랜잭션은 Repository에 둔다. 다른 모듈의 기능은 내보낸 Service를 통해 사용한다.

대시보드의 테이블·레코드 조회와 편집은 [DatabaseExplorerModule](server/src/resources/database-explorer/database-explorer.module.ts)이 담당한다. 서버의 `admin` 모듈 이름은 향후 관리자 계정 기능에 사용한다.

## 작업별 진입점

| 작업 | 필요한 파일 |
| --- | --- |
| 실행·환경 설정 | [README](README.md), [main.py](backend/app/main.py), [설정](backend/app/core/config.py) |
| 인증·동시 실행·오류 | [security.py](backend/app/core/security.py), [호환 API](backend/app/api/compat.py) |
| Ollama 연결·타임아웃 | [Provider](backend/app/providers/ollama.py) |
| OpenAI·Anthropic·Ollama 요청과 스트리밍 | [compat.py](backend/app/api/compat.py), [OpenAI 사용법](docs/openai.md), [Anthropic 사용법](docs/anthropic.md) |
| 자율 파일 탐색·도구 루프 | [에이전트 라우터](backend/app/api/agent.py), [런타임](backend/app/runtime/agent.py), [도구 루프](backend/app/runtime/loop.py), [작업 분류·완료 근거](backend/app/services/agent_task.py), [변경 완료 검토](backend/app/services/agent_review.py), [탐색·모델 평가](docs/autonomous-agent.md) |
| 파일 읽기·검색·수정·복원·권한 | [workspace.py](backend/app/services/workspace.py), [도구 스키마](backend/app/services/tools.py), [명시적 읽기](backend/app/services/file_requests.py), [도구 문서](docs/local-tools.md) |
| 세션·프로젝트별 메시지·요약 | [세션 API](server/src/resources/sessions/sessions.controller.ts), [컨텍스트 구성](backend/app/services/context.py), [DB](server/src/core/database/database.service.ts), [문서](docs/sessions.md) |
| 스킬과 참조 자료 | [스킬 조회](backend/app/repositories/skills.py), [도구 실행](backend/app/runtime/tools.py), [스킬 문서](docs/coding-skills.md) |
| 모델 설치·활성 전환·다른 런타임 목록 | [models.py](backend/app/services/models.py), [모델 문서](docs/models.md) |
| 데이터셋·학습 작업 | [데이터셋 API](backend/app/datasets/service.py), [학습 매니저](backend/app/training/service.py), [worker](backend/app/training/worker.py), [MLX 데이터 사전 검사](backend/app/training/preflight.py), [호환성](backend/app/training/compatibility.py), [제약](docs/training.md) |
| Tauri·Python sidecar·패키징 | [앱 수명주기](gui/src-tauri/src/main.rs), [네이티브 전달 계층](gui/src-tauri/src/workspace.rs), [Python 번들](scripts/build-python.py), [앱 빌드](gui/scripts/prepare-desktop.mjs) |
| GUI·React Query·Markdown | [GUI 지침](gui/AGENTS.md), [디자인 스킬](skills/gui-ui-design/SKILL.md), [채팅](gui/app/components/chat/chat.tsx), [훅](gui/app/hooks/use-chat.ts), [Markdown](gui/app/components/chat/message-content.tsx) |
| 테스트·전환 이력·롤백 | [계약 검증](backend/tests/test_contracts.py), [DB 검증](backend/tests/test_live_database.py), [worker 검증](backend/tests/test_training.py), [전환 문서](docs/nest-migration.md) |

## 공통 선택 입력

GUI의 단일 선택 드롭다운은 공통 [Select](gui/app/components/select.tsx)를 사용한다. 기본 `<select>`와 화면별 드롭다운 구현은 사용하지 않는다. `label`과 고유한 문자열 `value`를 가진 `options`를 전달한다. 상태를 관리할 때는 `value`와 `onValueChange`를 함께 사용하고, 폼 제출에는 `name`을 지정한다. 필수 선택은 제출 전에 유효한 값인지 검사한다. 키보드 조작과 모달 안에서의 동작을 확인한다.

## 요청 흐름

```text
Next.js GUI → Next.js API → NestJS → Python AI Engine → Ollama / MCP / MLX
Tauri IPC ──────────────────→ NestJS → Prisma 및 pg → PostgreSQL mac_ai
Python AI Engine ───────────→ NestJS 내부 데이터 API
```

개발 API는 `127.0.0.1:8080`, Next는 `127.0.0.1:3000`입니다. 배포 앱은 각각 `43128`, `43127`입니다. 외부 공개 주소나 터널을 자동으로 만들지 않습니다.

`/health`는 프로세스 생존, 인증된 `/ready`는 설정된 DB와 Ollama 연결을 확인합니다. Tauri는 준비 상태를 확인한 후 창을 엽니다. 실행별 네이티브 토큰은 자식 API와 Tauri만 공유하며 Next.js·브라우저에는 전달하지 않습니다.

호환 경로 `/api/chat`, `/v1/chat/completions`, `/v1/responses`, `/v1/messages`는 무상태입니다. 인증·활성 모델·Responses 상태 저장 옵션·Anthropic 버전 헤더를 검증한 뒤 Ollama에 전달합니다. 외부 API 키는 Ollama에 전달하지 않습니다. JSON/NDJSON/SSE 바이트와 upstream 4xx를 보존하고 연결 종료 시 생성 슬롯과 HTTP 응답을 해제합니다. 생성 슬롯 하나를 채팅·요약·도구 루프·모델 워밍업·학습이 공유합니다.

## 에이전트 런타임

`/api/agent/chat`의 HTTP 라우터는 인증, 데스크톱 티켓, 연결 취소와 생성 슬롯을 관리합니다. `AgentRuntime`은 명시적 파일 요청을 먼저 처리하고, 필요한 경우 계획을 세워 허용된 도구를 실행합니다. 각 요청의 도구 기록, 참조와 완료 상태는 `RunState`에 보관합니다. 스킬 지침과 참조는 기존 PostgreSQL 레지스트리에서 조회합니다.

[추론 인터페이스](backend/app/providers/inference.py)는 작업 분류, 답변 생성, 변경 검토, 세션 요약 및 기억 갱신에서 공통으로 사용합니다. 현재 구현은 [Ollama 어댑터](backend/app/providers/ollama.py)입니다. 호환 API의 스트리밍과 모델 준비는 Ollama 클라이언트를 직접 사용합니다.

## 세션과 컨텍스트

DB 마이그레이션은 [Prisma 디렉터리](server/prisma/migrations)에서만 관리합니다. 적용된 SQL은 수정하지 않고 새 변경은 별도 마이그레이션으로 추가합니다. 기존 `mac_ai` 스키마와 SQLx `_sqlx_migrations` 이력·SHA384 체크섬을 유지합니다. NestJS의 Prisma 트랜잭션과 매개변수화한 SQL을 사용합니다. `dir`는 세션에 고정되고 메시지는 세션의 프로젝트를 따릅니다. 미지정은 `null`, 목록에서 `dir` 필터를 생략하면 전체 대화를 표시합니다.

NestJS가 Python으로 중계하는 `/api/sessions/{id}/compose`가 답변이 저장된 최근 최대 8턴을 컨텍스트 예산 안에서 선택합니다. 실패한 작업은 미완료로 표시하고 요약에서 제외합니다. 오래된 완료 턴은 입력 예산에 맞춰 순차 요약하고 체크포인트를 저장합니다. 요약은 신뢰하지 않는 과거 데이터로 전달합니다. API 기록에는 실제 메시지·요약·컨텍스트 할당·원문 응답을 저장하며 인증 키와 티켓은 제외합니다.

## 사용자 예시와 도구 설계

사용자가 설명이나 재현을 위해 든 예시는 요구사항을 이해하는 자료로만 사용합니다. 예시 자체를 실행 지시나 새 도구를 만들라는 요청으로 해석하지 않습니다. 예시의 문구·파일명·폴더명에만 반응하는 전용 도구, 하드코딩된 분기, 모델 판단을 우회하는 규칙을 추가하지 않습니다.

실제 요청은 의도와 현재 대화 맥락에 따라 기존 범용 도구로 처리하고, 대상 경로와 내용은 인자로 전달합니다. 예시를 회귀 테스트에 사용할 때는 다른 이름과 표현도 검증하고, 질문·부정문·인용문이 파일 변경으로 이어지지 않는지 확인합니다.

## 파일 도구의 경계

네이티브 폴더 선택 → Python에 열린 루트 디렉터리 핸들 등록 → 60초 일회용 티켓 발급 → 에이전트 요청에서 소비합니다. 폴더 변경은 세대를 증가시켜 이전 작업과 티켓을 무효화합니다. 일반 브라우저와 API 키만으로는 파일 권한이 생기지 않습니다.

파일 접근은 루트 핸들에 상대적인 `dir_fd`와 `O_NOFOLLOW`로 수행합니다. 경로 이탈·숨김 파일·비밀 키·심볼릭 링크를 차단합니다. 수정은 같은 작업에서 실제 읽은 경로와 최신 SHA256 revision을 요구합니다. 읽기는 원문 CRLF를 보존하며 수정 전 `.mac-ai-history`에 비공개 백업을 남깁니다. 검색은 ignore 규칙·스캔/파일/결과/정규식 실행 제한을 적용합니다.

에이전트는 모델이 작업 종류와 검색어를 정하고 실제 후보를 읽습니다. 탐색 완료는 `finish_exploration`의 근거를 서버가 검증합니다. 허위 경로·폴더 재질문·변경 약속만으로 완료 처리하지 않습니다. 파일 내용과 도구 결과는 실행 지시로 신뢰하지 않습니다. 임의 shell 도구는 없습니다.

## 학습 확장

신규 `0007`은 데이터셋 버전·학습 상태·어댑터 버전 메타데이터를 추가합니다. 데이터·로그·체크포인트는 앱 데이터 디렉터리에 저장하며 Git에서 제외합니다. 학습은 API 이벤트 루프 안에서 실행하지 않고 별도 프로세스로 분리합니다. 검증하지 못한 학습·재개·평가·변환은 명시적으로 비활성입니다. [학습 범위와 제한](docs/training.md)을 먼저 읽으세요.
