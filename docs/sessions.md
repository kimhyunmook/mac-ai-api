# 대화 세션과 API 요청 기록

GUI 왼쪽에서 저장한 대화를 선택합니다. 대화의 각 턴에 있는 `POST /api/chat` 또는 `POST /api/agent/chat`을 펼치면 NestJS API에 보낸 JSON과 받은 응답 본문, HTTP 상태, 콘텐츠 타입이 표시됩니다. API 키는 요청 기록에 포함되지 않습니다. 첫 전송 시 세션이 생성되고 첫 메시지로 제목을 설정합니다.

## 요청 이력과 컨텍스트 관리

GUI는 브라우저에서 세션 ID와 이번 사용자 메시지만 보냅니다. Python compose 서비스가 NestJS에서 받은 이전 질문과 답변 쌍에서 `messages`와 요약을 구성하고 Next.js가 중계합니다. 이전에 저장된 요청도 메시지 수가 `1, 3, 5, 7`처럼 늘어 이력을 포함하고 있었습니다. 다만 대화가 길어져도 계속 전체 이력을 보내던 한계가 있어 아래 정책을 적용합니다.

- 대화 턴 수만으로 자르지 않고, `AI_CONTEXT_TOKENS` 예산을 우선합니다. 기본값은 `65536`이며 허용 범위는 `2048`~`262144`입니다. 프롬프트 입력에는 컨텍스트의 최대 75%를 사용하고 나머지는 생성 출력과 템플릿 오버헤드에 남깁니다.
- 예산 안에서는 최근 대화 최대 8턴(사용자·어시스턴트 쌍)을 통째로 보냅니다. 메시지 크기가 크면 8턴보다 적게 유지합니다. 토큰 수는 UTF-8 바이트 기반 보수 추정치이므로 실제 토크나이저와 일치한다고 보장하지 않습니다.
- 이보다 오래된 턴은 현재 선택 모델(Ollama)로 사실, 목표, 결정, 제약, 미해결 항목을 요약합니다. 다음 요청에는 저장된 요약과 최근 원문 메시지를 함께 보냅니다. 요약은 `chat_sessions`에 checkpoint 턴 ID와 함께 저장하고, 원래 턴과 API 요청·응답 기록은 그대로 보존합니다.
- 요약은 이전 요약과 그 뒤에 새로 제외되는 완료 턴을 누적해 갱신합니다. 실패한 작업도 답변이 저장된 경우 미완료 표시와 함께 최근 대화에 포함합니다. 실패한 턴은 누적 요약과 세션 기억 판단에서 제외합니다. 취소·진행 중이거나 답변이 없는 턴은 전달하지 않습니다.
- 요약 생성 또는 컨텍스트 초과를 처리할 수 없으면 사용자에게 오류를 반환합니다. 이력 일부를 알리지 않고 버리지는 않습니다.

Ollama 문서는 요청마다 `messages`를 대화 이력으로 넘기도록 정의합니다. 컨텍스트 길이는 입력뿐 아니라 생성 공간을 제한하며, 큰 컨텍스트는 메모리 사용량을 높입니다. Ollama의 문서상 기본값은 VRAM 24 GiB 미만에서 4K이며, 코딩 에이전트에는 64K 이상을 권하지만 메모리 여유를 확인하고 설정해야 합니다. 이 앱은 코딩 작업용으로 64K(`65536`)를 기본값으로 사용합니다. GUI·Python 서버와 패키지 앱 환경을 같은 값으로 설정합니다. 실행 중 Ollama 모델의 실제 컨텍스트와 CPU/GPU 오프로딩은 `ollama ps`로 확인합니다.

### 세션 기억

파일명과 읽기 지시, 대상과 내용이 명확한 생성·추가 명령 등 단일 파일 작업은 기존 세션 기억을 그대로 사용합니다. 그 밖의 사용자 메시지를 보낼 때 현재 선택 모델이 최신 메시지와 기존 세션 기억을 비교합니다. 모델은 문장의 의미와 적용 범위를 보고 유지, 갱신, 제거 여부를 판단합니다. 지속적으로 적용할 지시와 사용자 선호를 기억에 반영하고, 한 번의 답변에 적용할 요청은 해당 턴에서 처리합니다. 새 지시가 기존 지시와 충돌하면 해당 항목을 갱신하며 다른 항목은 보존합니다.

갱신은 답변 생성 전에 해당 세션의 PostgreSQL 행에 저장됩니다. 이후 일반 채팅과 파일 에이전트가 같은 기억을 받습니다. 대화 이력 압축은 별도 체크포인트를 사용하므로 이전 턴이 요약되어도 세션 기억을 계속 전달합니다. 파일 변경 등 실제 작업 권한은 현재 요청과 선택 폴더를 기준으로 확인합니다. 기억이 동시에 갱신되면 오래된 판단은 저장하지 않고 재시도 오류를 반환합니다.

모델의 판단은 [Ollama Structured Outputs](https://docs.ollama.com/capabilities/structured-outputs)로 받고 서버에서 검증합니다. PostgreSQL의 조건부 갱신으로 기존 기억의 버전을 확인합니다. [PostgreSQL 트랜잭션 격리](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED)

### 큰 작업용 할당

| 설정 | 기본값 | 적용 범위 |
| --- | --- | --- |
| `AI_CONTEXT_TOKENS` | `65536` | GUI 요청과 Python 에이전트의 입력+출력 컨텍스트 |
| `AI_MAX_OUTPUT_TOKENS` | `8192` | GUI 일반 채팅과 Python 에이전트의 호출당 생성 상한. 컨텍스트의 25% 이내로 제한 |
| `AI_TOOL_ROUNDS` | `24` | 에이전트의 도구 실행 라운드, 라운드당 최대 3회 호출 후 최종 답변 호출 |
| `AI_REQUEST_TIMEOUT_SECONDS` | `600` | Ollama 호출 하나의 대기 상한과 GUI 요약 호출 타임아웃 |

출력 설정 허용 범위는 256~65536, 도구 라운드는 1~64, 타임아웃은 30~3600초입니다. 64K에서는 입력 추정치에 최대 49152토큰을 배정하고 생성 상한은 8192토큰입니다. 시스템 지침·도구 정의·도구 결과도 입력 예산에 포함됩니다. 라운드 수를 늘려도 컨텍스트 한도 검사는 유지되며 무제한 작업을 보장하지 않습니다. 요약 생성 출력은 별도로 최대 900토큰입니다.

프로젝트 `.env`와 패키지 앱 `~/Library/Application Support/local.mac-ai.desktop/.env`에서 조정합니다. 변경 후 해당 Python·Next 프로세스 또는 Tauri 앱을 다시 실행해야 합니다. 직접 API 요청에서 `num_ctx`를 지정하면 환경 변수보다 우선하므로 `4096`을 계속 보내면 해당 요청은 4K로 처리됩니다. OpenAI·Anthropic 호환 API를 직접 호출하는 클라이언트의 출력 옵션은 클라이언트가 제어합니다.

이 정책은 GUI 세션 경로에 적용됩니다. Python의 OpenAI·Anthropic 호환 엔드포인트는 공급자 API처럼 무상태 요청입니다. 외부 SDK 호출자는 각 요청에 `messages` 전체(또는 자신의 요약과 최근 메시지)를 넣어야 합니다. Python 게이트웨이가 외부 SDK의 `session_id`를 자동 저장하거나 대화를 연결하지 않습니다.

## 공식 문서와 적용 범위

- OpenAI Conversations의 지속적인 대화 식별자와 항목 개념을 참고해 서버에서 세션 ID를 부여하고 턴을 정렬합니다. [OpenAI Conversation state](https://developers.openai.com/api/docs/guides/conversation-state)
- Anthropic Messages 및 Ollama Chat 형식에 맞춰 `role`과 `content`가 있는 이전 성공 메시지를 다음 모델 요청에 포함합니다. [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) · [Ollama Chat](https://docs.ollama.com/api/chat)
- Ollama 컨텍스트는 모델 입력+출력 토큰 한도와 메모리 비용을 고려합니다. [Ollama Context length](https://docs.ollama.com/context-length)
- 요청 JSON은 PostgreSQL JSONB에 보관합니다. 응답은 NestJS API가 반환한 JSON 문자열이나 NDJSON 줄을 그대로 표시하기 위해 text로 보관합니다. JSONB는 요청의 구조와 값을 보존하며 공백이나 키 순서는 다시 포맷될 수 있습니다. [PostgreSQL JSON 타입](https://www.postgresql.org/docs/15/datatype-json.html) · [Ollama 스트리밍](https://docs.ollama.com/api/streaming)

## PostgreSQL 구조

| 테이블 | 주요 내용 |
| --- | --- |
| `mac_ai.chat_sessions` | 세션 ID, 제목, 생성·갱신 시각 |
| `mac_ai.chat_turns` | 세션별 턴 ID, API 경로, 요청 JSONB, 응답 본문, 상태, 상태 코드, 시각 |
| `mac_ai.chat_messages` | 턴의 사용자·어시스턴트 메시지, 스킬 참조 경로 |
| `mac_ai.chat_sessions.context_summary` | 압축된 과거 대화의 요약과 `summary_through_turn_id` 체크포인트 |
| `mac_ai.chat_sessions.session_memory_summary` | 해당 세션의 지속적인 사용자 지시와 선호 요약 |

요청과 사용자 메시지는 생성 전에 하나의 트랜잭션으로 기록합니다. 성공하면 응답과 어시스턴트 메시지를 함께 저장합니다. 실패하거나 취소된 턴도 요청 확인을 위해 보관합니다. 세션당 진행 중인 턴은 하나입니다. 대화를 다시 열어도 입력창의 **생성 중지**로 중단할 수 있습니다. `POST /api/sessions/{session}/turns/{turn}/cancel`은 지정한 진행 중 요청만 취소하고 같은 서버의 해당 실행이 정리될 때까지 기다립니다. 실행이 사라진 경우 남아 있는 진행 상태만 해제합니다. 이미 적용된 파일 변경은 유지됩니다. 프로세스가 종료되어 기록이 남아 있으면 10분이 지난 다음 같은 세션에서 새 요청을 보낼 때 실패 상태로 정리합니다. 스트리밍 본문 기록 상한은 384 KiB이며, 이를 넘은 턴은 실패 상태와 저장된 구간을 확인할 수 있습니다.

세션 기록은 GUI가 실행한 NestJS API 테스트 호출에 적용됩니다. Python의 기존 채팅 엔드포인트를 외부 SDK에서 직접 호출하는 경우 기존 요청 형식으로 동작합니다. 한 개의 게이트웨이 API 키가 세션 목록에 접근하므로 지금 구성은 단일 사용자용입니다.

## 관련 파일

- [세션 마이그레이션](../server/prisma/migrations/0_legacy/migration.sql#L37)
- [요약 체크포인트 마이그레이션](../server/prisma/migrations/0_legacy/migration.sql#L138)
- [Python 세션 API와 트랜잭션](../backend/app/api/sessions.py)
- [Next.js 채팅 테스트 요청](../gui/app/api/chat/route.ts)
- [세션 컨텍스트 예산·요약기](../gui/app/api/chat/context.ts)
- [스트리밍 기록](../gui/app/api/chat/recording.ts)
- [GUI 요청·응답 표시](../gui/app/components/chat/sessions.tsx)

## 파일 작업 실행 결과

에이전트 응답의 `execution`에는 `task_id`, 경로별 `actions`, `attempted`, `completed`, `failed`, `status`가 포함됩니다. 상태는 `completed`, `partial`, `failed`, `no_change`이며 HTTP 상태와 구분합니다. 집계는 실제 시도한 파일 변경의 경로별 최종 상태이고, 자연어 요청의 모든 목표가 충족됐다는 판정은 아닙니다. 조회만 수행하면 파일 변경 없음으로 표시합니다.

전체 JSON을 기존 `chat_turns.response_body`에 저장하므로 추가 DB 마이그레이션은 필요하지 않습니다. GUI는 응답에서 실행 결과를 읽어 API 200 옆에 별도 표시합니다. 과거 응답처럼 실행 필드가 없으면 작업 결과 미확인으로 표시하며, 어시스턴트 문장만으로 성공으로 추정하지 않습니다. 일회용 네이티브 티켓과 인증 토큰은 API 기록 본문에 저장하지 않습니다.

## 프로젝트 폴더별 대화

`mac_ai.chat_sessions.dir`에 생성 당시 선택된 폴더의 정규화된 절대 경로를 저장합니다. 프로젝트를 선택하지 않으면 SQL NULL입니다. 기존 세션도 NULL로 유지하며 과거 문장에서 폴더를 추측하지 않습니다. 세션 생성 후 폴더 값은 변경할 수 없고, 메시지·요약·API 기록은 해당 세션의 폴더에 속합니다. 스킬·모델 설정과 기존 대화 데이터는 삭제하지 않습니다.

- 폴더 선택: `GET /api/sessions?dir=<URL 인코딩한 절대 경로>`로 그 폴더의 최근 대화를 조회합니다.
- 폴더 미선택: `GET /api/sessions`로 모든 프로젝트와 미지정 대화를 조회합니다. 기존과 같이 한 번에 최근 100개 세션을 반환합니다.
- 세션 생성: `POST /api/sessions`에 `{ "dir": "/Users/.../project" }` 또는 `{ "dir": null }`을 보냅니다. 빈 본문도 미지정으로 처리합니다.
- 턴 생성: `POST /api/sessions/{id}/turns`에도 같은 `dir`을 보냅니다. 세션과 다르면 409로 거부합니다. GUI 채팅 요청 `/api/chat`도 `dir`을 전달하며 요약 생성 전에 프로젝트가 일치하는지 검사합니다.
- 메시지 조회: 세션 상세 JSON의 세션·각 턴·각 메시지에 `dir`을 포함합니다. 폴더 정보는 세션에 한 번만 저장하고 조회 시 결합하므로 메시지마다 값이 달라지지 않습니다.
- DB 조회: `mac_ai.chat_message_history` 뷰는 `dir`, 세션·턴 ID, 역할, 내용, 참조 파일을 제공합니다. `chat_messages`에는 관계로 결정되는 폴더 문자열을 중복 저장하지 않습니다.

```sql
-- 전체 메시지: 프로젝트 미지정 행의 dir은 SQL NULL
SELECT dir, session_id, turn_id, role, content
FROM mac_ai.chat_message_history
ORDER BY turn_id, role DESC;

-- 지정 프로젝트의 작업·대화
SELECT dir, session_id, turn_id, role, content
FROM mac_ai.chat_message_history
WHERE dir = '/Users/a12/Desktop/back/mac-ai-api'
ORDER BY turn_id, role DESC;
```

GUI는 폴더 변경·연결 해제 시 새 대화로 전환하고 첨부·로컬 이력을 비웁니다. 전체 목록에서 다른 프로젝트 기록을 열 수 있지만, 이어서 보내려면 동일한 프로젝트를 선택한 뒤 대화를 다시 열어야 합니다. 과거 대화를 여는 동작만으로 PC 폴더 접근 권한을 부여하지 않습니다. 앱 화면 재로딩 시 네이티브 `get_workspace`로 기존 선택 폴더를 복원합니다. `dir`은 기록 분류 값이며 파일 접근은 기존 네이티브 티켓·workspace 검증을 따릅니다.

세션 디렉터리 변경은 [Prisma 기준 SQL](../server/prisma/migrations/0_legacy/migration.sql#L144)에 포함됩니다. [DB 전환 절차](nest-migration.md)에 따라 적용합니다.
