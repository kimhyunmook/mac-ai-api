# 코딩 스킬과 도구

GUI에서 `rust-code-review`를 선택하면 맥북 Ollama가 해당 스킬의 리뷰 절차를 사용합니다. 일반 채팅은 기존 스트리밍 경로를 사용합니다. 스킬 채팅은 서버가 도구 호출을 완료한 뒤 답변을 표시하고, 실제로 읽은 참조 경로도 보여 줍니다.

## PostgreSQL 연결

프로젝트 전용 데이터베이스를 생성하고 그 소유자에 해당하는 접속 문자열을 Python 서버의 `DATABASE_URL`로 설정합니다. 로컬 PostgreSQL의 실제 사용자, 포트, 데이터베이스 이름에 맞춰 바꾸세요. 이 값은 Next.js에 필요하지 않습니다.

```sh
createdb mac_ai
cd ~/Desktop/back/mac-ai-api
source ./.env
export DATABASE_URL='postgresql://YOUR_PG_USER@127.0.0.1:5432/mac_ai'
cd backend
.venv/bin/python -m app.main
```

Python 서버는 연결 시 기존 SQLx 이력과 SHA384 체크섬에 호환되는 마이그레이션을 실행하고 기본 스킬과 도구를 등록합니다. 기존 스킬 행에 대한 수정은 재시작 시 보존됩니다. `DATABASE_URL`을 설정하지 않으면 일반 채팅을 사용할 수 있으며 GUI의 스킬 목록은 비어 있습니다.

## 파일과 데이터 구조

| 변경할 기능 | 위치 |
| --- | --- |
| 기본 Rust 리뷰 스킬 | [SKILL.md](../skills/rust-code-review/SKILL.md) |
| 필요할 때 읽는 리뷰 체크리스트 | [references/checklist.md](../skills/rust-code-review/references/checklist.md) |
| DB 테이블과 관계 | [SQL 마이그레이션](../migrations/0001_agent_registry.sql) |
| 연결, 기본 데이터 등록, 조회 | [registry.rs](../backend/app/repositories/database.py) |
| 스킬 선택과 Ollama 도구 호출 루프 | [agent.rs](../backend/app/api/agent.py) |

- `mac_ai.skills`에는 스킬 이름, 설명, 본문, 활성화 상태를 저장합니다.
- `mac_ai.skill_resources`에는 스킬별 `references/*.md` 경로와 내용을 저장합니다.
- `mac_ai.tools`에는 도구의 `name`, `description`, `input_schema`를 저장합니다. 입력 스키마는 PostgreSQL JSONB입니다.
- `mac_ai.skill_tools`는 스킬과 허용 도구의 연결입니다. 도구 이름을 등록해도 대응하는 Python 실행 코드가 있어야 사용할 수 있습니다.

## 스킬과 도구 흐름

1. GUI가 인증된 `GET /api/skills`에서 이름과 설명을 가져옵니다.
2. 선택된 스킬 이름과 대화 이력이 `POST /api/agent/chat`에 전달됩니다. 해당 스킬 본문만 Ollama의 시스템 메시지로 들어갑니다.
3. 활성 스킬에 연결된 `read_skill_reference` 도구가 있으면 Ollama에 함수 정의를 전달합니다. DB의 `input_schema`는 Ollama의 `function.parameters`로 매핑됩니다.
4. 모델이 도구를 호출하면 Python은 현재 스킬의 참조 행만 조회하고 Ollama의 `tool` 메시지로 결과를 돌려줍니다. 기본 최대 24라운드이며 각 라운드에 허용된 도구 호출은 세 개입니다.

파일 패키지는 Agent Skills의 `SKILL.md` 이름·설명·본문과 필요시 참조를 읽는 구조를 따릅니다. 도구 정의 필드는 Claude의 규격을 따르고, 실제 호출·결과 전달은 Ollama 형식을 사용합니다. Claude 호스팅의 컨테이너와 Skills API는 이 로컬 실행 흐름에 포함되지 않습니다. [Agent Skills 사양](https://agentskills.io/specification) · [Claude 도구 정의](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) · [Ollama 도구 호출](https://docs.ollama.com/capabilities/tool-calling)

## DB 접근 방식

기존 Rust 서버는 SQLx를 사용했습니다. Python 전환 후에는 `asyncpg`의 파라미터 쿼리·트랜잭션·연결 풀을 사용하고 SQL 파일과 기존 migration 이력을 보존합니다. ORM을 도입하기 위한 스키마 재생성은 하지 않습니다.

## GitHub에서 가져온 스킬

아래 스킬은 Docker의 `rag_db.mac_ai`에 등록되어 있습니다. 출처 리비전과 라이선스는 각 스킬의 `references/source.md`, `references/license.md`에 저장되어 있습니다.

| GUI 이름 | 용도 | 원본 스냅샷 |
| --- | --- | --- |
| `frontend-design` | 새 UI와 리디자인의 시각 방향, 타이포그래피, 레이아웃 | [Anthropic](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design) |
| `web-design-guidelines` | 접근성, 폼, 포커스, 반응형 UI 리뷰 | [Vercel 스킬](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/web-design-guidelines) · [가이드](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/command.md) |
| `vercel-react-best-practices` | React·Next.js 데이터 로딩, 번들, 렌더링 리뷰 | [Vercel](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/react-best-practices) |
| `vercel-composition-patterns` | React 컴포넌트 합성, 상태 분리, 재사용 | [Vercel](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/composition-patterns) |

스킬을 고르고 검토할 코드나 화면 요구사항을 메시지에 넣으세요. Vercel 스킬은 DB에 저장한 참조 문서를 필요할 때 읽습니다. 원본의 설치·업데이트 스크립트는 실행 경로에 포함되지 않습니다.
