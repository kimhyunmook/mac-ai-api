# 기본 PC 조회 도구

기본 도구는 DB 스킬과 무관하게 [Python 코드](../backend/app/services/workspace.py)에 등록되어 있다. 설치된 PC에서 Tauri가 시작한 Python API가 실행하므로, 원격 서버가 아닌 앱을 설치한 PC의 선택 폴더를 읽는다.

## 사용법

1. Ollama와 필요한 경우 PostgreSQL을 실행하고 Tauri 앱을 시작한다.
2. 사이드바에서 **프로젝트 폴더 선택**으로 AI가 파일을 읽고 생성·수정·이동·삭제할 범위를 지정한다.
3. 기본 채팅에서 “checkout 폴더의 calculateTotal 함수를 찾아 세금 계산을 수정해 줘”처럼 폴더 이름, 파일 이름 또는 코드 일부와 원하는 변경을 요청한다.
4. 도구 호출을 지원하는 모델이 필요한 파일을 검색·읽고, 요청한 변경을 실제 파일에 적용한 뒤 결과를 확인한다. 지원하지 않는 모델이면 오류를 표시한다.
5. **폴더 연결 해제**를 누르면 AI의 파일 접근이 해제된다.

수동 파일 첨부도 함께 사용할 수 있다. 도구 선택을 위해 DB에 tool 행을 만들거나 스킬을 선택할 필요는 없다. 스킬을 선택하면 기본 도구와 그 스킬의 참조 도구를 함께 제공한다.

## 명확한 파일 읽기 요청

`agent.md 읽어봐`, `docs/agent.md 파일 읽어봐`, `agent.md`처럼 명확한 파일 읽기는 [파일 요청 처리기](../backend/app/services/file_requests.py)가 모델 추론 전에 처리한다. 먼저 선택 폴더의 지정 경로를 `read_file`로 조회하고 실패하면 `search_files`로 이름을 찾는다. 정확한 이름을 먼저 찾고, 대소문자·단복수(`agent.md` → `AGENTS.md`)·하이픈/밑줄·작은 오타도 점수로 비교한다. 가장 가까운 후보가 명확하면 실제 경로를 알려주고 읽으며, 비슷한 후보가 여럿이거나 점수가 낮으면 경로를 선택하도록 안내한다. 검색 결과는 점수와 경로 순으로 정렬하고 최대 30개를 반환한다. `다시 읽어봐`는 직전 사용자 메시지들의 파일 이름을 찾아 새로 조회한다. 이전 어시스턴트의 “파일이 없다”는 답변을 사실로 사용하지 않는다.

이 응답의 `source`는 `workspace_file_reader`이며 `tool_events[].source=application`으로 앱이 직접 실행한 조회를 모델이 선택한 호출과 구분한다. 응답에는 읽은 내용과 참조 경로가 포함되며 긴 파일은 일부임을 명시한다. `workspace`에는 서버의 실제 `enabled`, `selected`, `root`가 포함된다. 폴더가 연결되지 않은 상태에서는 파일이 없다고 추측하지 않고 Tauri 실행 또는 폴더 선택을 안내한다. 코드 분석·요약과 문맥이 필요한 편집은 모델 도구 루프를 사용한다.

## 도구가 명확한 한 줄 요청

| 입력 예시 | 실행 도구 |
| --- | --- |
| `README.md 파일 읽어봐` | `read_file` |
| `README.md 끝에 "hi"라고 적어줘` | `read_file → append_file` |
| `notes.txt 파일을 "hello world" 내용으로 만들어줘` | `create_file` |
| `README.md에서 기존 실행 명령을 새 명령으로 바꿔 줘` | 모델이 파일을 읽고 기존 블록에 `edit_file` 사용 |

그대로 적을 텍스트가 여러 단어면 따옴표로 감싼다. 명확한 한 줄 추가·생성은 서버가 선택 폴더 권한을 확인한 뒤 지정된 도구를 실행한다. 추가는 파일 끝에 새 줄로 넣으며 기존 파일을 다시 읽고 revision을 확인한다. 생성은 같은 이름의 파일이 있으면 실패한다. 실제 결과를 검증해 API 기록의 `execution`에 남긴다.

## 도구 정의

| 이름 | 인자 | 반환 |
| --- | --- | --- |
| `get_system_info` | 없음 | OS, CPU 아키텍처, 논리 CPU 수, 폴더 선택 여부 |
| `list_directory` | `path` (루트는 빈 문자열) | 선택 폴더 안의 파일·하위 폴더, 최대 100개 |
| `search_files` | `query`, `mode`: `name`/`content`/`regex`, 선택적 `path`, `case_sensitive` | 파일 이름 검색 또는 대소문자를 구분하는 문자열 내용 검색 |
| `read_file` | `path`, 선택적 `start_line`, `max_lines` | 줄 번호 없는 원문, 범위·잘림·다음 위치와 파일 전체 SHA-256 `revision` |
| `create_directory` | `path` | 하위 폴더 생성 (부모 폴더가 있어야 함) |
| `create_file` | `path`, `content` | 새 UTF-8 파일 생성; 기존 파일 덮어쓰기 거부 |
| `edit_file` | `path`, `expected_revision`, `old_text`, `new_text` | 정확히 한 곳에 있는 코드 블록 교체 |
| `append_file` | `path`, `expected_revision`, `content` | 현재 파일 끝에 원문 추가; 작업 내 동일 호출 중복 방지 |
| `move_file` | `path`, `destination`, `expected_revision` | 파일 이동·이름 변경; 기존 목적지 덮어쓰기 거부 |
| `delete_file` | `path`, `expected_revision` | 백업을 만든 뒤 파일 삭제 |
| `restore_file` | `change_id`, `expected_current_revision` | 백업 내용을 원래 파일 경로에 복원 |

파일 CRUD 권한은 선택 폴더 내부에 한정된다. 수정·이동·삭제 전에 `read_file`로 읽은 `revision`이 현재와 같아야 한다. `edit_file`의 `old_text`가 여러 곳에 있으면 더 넓은 코드 블록을 다시 읽어 특정해야 한다. 셸 실행·화면 캡처·입력 제어 도구는 등록하지 않는다. 시스템 정보 도구도 사용자 계정·환경 변수·API 키를 반환하지 않는다.

## 실행 흐름

```text
Tauri 폴더 선택
  → 네이티브 명령이 별도 토큰으로 Python API에 폴더 범위 등록
  → Tauri 채팅 요청은 /api/agent/chat으로 전송
  → 네이티브가 발급한 일회용 티켓을 Python이 소비하고 선택 폴더 세대를 고정
  → Python이 조회·변경 도구 JSON Schema를 Ollama에 제공
  → Ollama assistant.tool_calls
  → Python 허용 목록 디스패처가 도구 실행
  → role=tool 결과를 messages에 추가해 Ollama 재호출
  → 최종 답변과 tool_events 반환
```

Tauri가 생성한 `DESKTOP_WORKSPACE_TOKEN`을 API 자식 프로세스에 전달한다. 폴더 등록 `/api/local/workspace`와 티켓 발급 `/api/local/ticket`은 API 키와 별도 토큰을 모두 요구한다. 네이티브 `authorize_workspace_request`가 발급받은 60초 유효·일회용 티켓을 Next.js가 `x-desktop-agent-ticket` 헤더로 전달한다. 에이전트는 티켓이 있는 요청에만 PC 도구를 제공하며 일반 API 키만으로는 선택 폴더에 접근하지 못한다. 폴더 변경·해제는 이전 티켓과 진행 중 작업의 다음 도구 실행을 무효화한다. 브라우저가 보낸 폴더 경로로 직접 권한을 만들 수 없다. Tauri에서 시작하지 않은 일반 Python 서버는 이 토큰이 없으므로 PC 기본 도구를 활성화하지 않는다.

실행 범위는 기본 최대 24회 도구 라운드(`AI_TOOL_ROUNDS`로 1~64 설정), 라운드당 최대 3개 호출이다. 실패한 호출은 `error`, `code`, `message`, `retryable`, `path`로 모델에 반환한다. 편집 일치 실패와 읽기 증거·revision 문제는 도구·경로별 최대 2회 실제 재조회 후 재판단하고, 권한 오류·동일 실패 반복은 중단한다. 변경 후 서버가 파일을 재조회해 `verified`를 기록한다. 알 수 없는 이름·인자는 실행하지 않는다. 폴더 밖 절대 경로·상위 경로 이동·외부 symlink·숨김 경로·`.pem`·`.key`·`node_modules`·`target`·`dist`는 차단한다. 내용 검색은 gitignore를 적용하고 파일 최대 10,000개, 읽은 텍스트 총 4 MiB, 결과 최대 약 30개로 제한한다. 파일은 UTF-8 256 KiB 이하만 읽고 결과는 일부만 반환한다. 도구 대화가 추정 컨텍스트 예산을 넘으면 오류를 반환한다.

응답의 `tool_events`에는 실제 도구 이름·인자·결과가 들어간다. DB 세션이 연결되었다면 턴별 API 응답 원문에 함께 저장되어 GUI에서 펼쳐 확인할 수 있다. 성공한 `read_file` 경로는 참조 파일에도 표시한다. 시스템 정보·파일 내용은 필요한 시점에 새로 조회하며, 이후 대화 컨텍스트에는 기존 정책에 따라 최종 답변 및 요약을 사용한다.

## 변경·복원 정책

수정·이동·삭제 전 내용은 선택 폴더 내부 `.mac-ai-history/change-*.json`에 저장한다. 이 숨김 폴더는 모델의 일반 파일 도구로 읽거나 수정할 수 없다. 버전 백업에는 코드 원문이 포함되므로 프로젝트 Git 저장소에서는 `.mac-ai-history/`를 `.gitignore`에 추가한다. 백업 파일은 소유자만 읽고 쓸 수 있는 권한으로 생성된다. 도구 결과의 `backup_id`를 `restore_file.change_id`에 넣어 복원한다. 원래 파일이 없어야 하는 경우 `expected_current_revision`을 빈 문자열로 주고, 파일이 있으면 먼저 읽은 최신 revision을 준다.

수정은 같은 폴더의 임시 파일을 작성·동기화한 뒤 교체한다. 기존 파일 권한은 유지한다. 쓰기 경로의 symlink·상위 경로 이동·숨김 경로는 허용하지 않는다. 모델이 파일을 읽은 뒤 사용자 편집으로 내용이 바뀌면 충돌로 거부하며 다시 읽어야 한다. 파일 크기 제한은 256 KiB다. 폴더 생성과 파일 CRUD를 지원하며 폴더의 재귀 이동·삭제는 제공하지 않는다.

여러 파일을 변경하는 작업은 파일별로 적용된다. 이후 모델 호출 또는 컨텍스트 한도 때문에 작업이 중단되면 이미 적용된 변경을 `partial` 응답과 `tool_events`에 표시한다. 이동 백업 복원은 원래 경로에 내용을 복원하며 이동 목적지 파일을 자동 삭제하지 않는다. 파일 목록은 턴 완료·실패 후 React Query 캐시를 갱신해 다시 불러온다.

## 파일별 진입점

- [파일 이름 유사도와 순위](../backend/app/services/workspace.py)
- [기본 정의·실행기·폴더 권한 API](../backend/app/services/workspace.py)
- [버전 검사·원자적 저장·백업·복원](../backend/app/services/workspace.py)
- [Ollama 도구 루프와 스킬 결합](../backend/app/api/agent.py)
- [Tauri 자식 서버 토큰 전달](../gui/src-tauri/src/main.rs)
- [네이티브 폴더 등록·해제](../gui/src-tauri/src/workspace.rs)
- [Tauri 요청 감지 훅](../gui/app/hooks/use-chat.ts)
- [Next.js 라우팅·응답 기록](../gui/app/api/chat/route.ts)
- [폴더 접근 UI](../gui/app/components/chat/workspace-panel.tsx)

모델의 `tool_calls` 메시지와 도구 결과를 다음 요청에 함께 보내는 구조는 [Ollama 공식 Tool calling 문서](https://docs.ollama.com/capabilities/tool-calling)를 따른다.

## 후속 보완 계획

원문과 줄 번호 분리, 편집 실패 복구, 작업 결과 표시, 네이티브 권한 강화의 설계·구현 결과·제약은 [파일 도구 보안·정확성 문서](file-tool-improvement-plan.md)를 참고한다. 읽기·검색·변경·백업은 `cap-std` 디렉터리 capability 기준으로 실행한다. 현재 작업에서 실제로 읽은 경로와 revision이 있어야 기존 파일을 수정할 수 있다.

## 자율 탐색

모호한 기능·UI 요청도 모델이 작업 종류와 검색어를 결정하고, 검색 후보의 실제 내용을 읽은 뒤 탐색을 완료한다. 탐색 모드에는 쓰기 도구를 제공하지 않는다. 종료 조건과 결과 필드는 [자율 프로젝트 탐색](autonomous-agent.md)을 참고한다.
