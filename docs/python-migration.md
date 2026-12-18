# Rust 서버 → Python 전환 기록

사용자가 제공한 `CODEX_PYTHON_MIGRATION.md`를 전환 요구사항 자료로 검토했습니다. 문서의 예시 디렉터리·추천 모델명을 현재 환경의 실측값으로 대체하지 않았으며 기존 GUI/DB/활성 모델을 우선 보존했습니다.

## 구조와 유지 범위

기존 서버는 Axum/SQLx Rust API였고 Next.js SSR이 HTTP를 중계하며 Tauri가 두 서버를 시작했습니다. Python의 AI·학습 라이브러리를 독립적으로 확장하기 위해 API 비즈니스 로직을 FastAPI/Pydantic/httpx/asyncpg로 옮겼습니다. 의존성은 `backend/uv.lock`으로 고정합니다.

| 기존 대상 | 변경 후 |
| --- | --- |
| 루트 Rust `src/`, `Cargo.toml`, `Cargo.lock` | 비공개 백업 후 제거; Python `backend/app`이 실행 기준 |
| Axum main/auth/compat/API | Python main/core/api로 이관 |
| SQLx registry/sessions/models | asyncpg repositories/api/services로 이관; 기존 SQL 파일·SHA384 이력 유지 |
| local_tools/workspace_mutations/file_requests/filename_match | 열린 루트 핸들 기반 Python workspace와 파일 요청 처리기로 이관 |
| agent_task / agent loop | Python 작업 분류·실행·완료 근거 검증으로 이관 |
| Next.js 대화 컨텍스트·요약 | Python compose 서비스로 이관, Next는 인증된 중계 |
| `gui/src-tauri` | 폴더 선택·ACL·티켓 전달·프로세스 수명주기의 최소 Rust 유지 |
| Next.js TS/React Query/Markdown/테마/레이아웃 | 유지; API 대상 이름과 중계만 변경 |
| Ollama/기존 PG/스킬 카탈로그 | 유지; 모델 다운로드·활성 모델 교체 없음 |
| Python standalone 번들 | PyInstaller onedir; 인터프리터/네이티브 라이브러리 포함 |
| MLX/평가/export | 독립 확장 경계, 미검증 기능 비활성; [학습 문서](training.md) |

기존에 별도 MCP/RAG 실행 기능은 없었으므로 전환을 이유로 추가하지 않았습니다. 임베딩 모델 다운로드·학습 인프라(Celery/Redis 등)도 추가하지 않았습니다.

## API·데이터 보존

`/health`, `/chat`, `/api/chat`, `/v1/models`, `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, 스킬·모델 설정·런타임·세션·턴·네이티브 권한 경로를 유지합니다. 새 `/ready`, 세션 `/compose`, native `/files`, 데이터셋·학습 기반 API만 추가합니다. JSON/NDJSON/SSE, upstream 4xx, 타임아웃, 생성 동시 실행 제한을 검증합니다.

기존 마이그레이션 0001~0006을 변경하지 않습니다. 0007은 학습 관련 테이블을 추가하며 기존 테이블이나 메시지를 삭제하지 않습니다. 기존 사용자 데이터에서 세션 10개와 활성 `gemma4:e4b`가 유지되는 것을 확인했습니다. 새 nullable 프로젝트 디렉터리와 요청·응답 원문 계약을 검증했습니다. 새 integration 테스트 행만 생성·정리했습니다.

## 실행 및 의존성

[README 실행 명령](../README.md)을 따릅니다. Python은 3.12.16, uv는 0.13.15로 환경을 만들었으며 실제 패키지 버전은 [uv.lock](../backend/uv.lock)에 고정되어 있습니다. Tauri 개발은 `.venv/bin/python -m app.main`, 배포는 `runtime/python-api/mac-ai-api`를 실행합니다. 루트 `cargo run`은 더 이상 API 실행 명령이 아닙니다.

개발 서버는 `127.0.0.1:8080`, 일반 Next는 `127.0.0.1:3000`, 앱 번들은 `43128`/`43127`입니다. Tauri는 인증된 readiness 확인 후 창을 생성합니다. 앱 종료 시 SIGTERM으로 정리한 뒤 제한 시간을 넘기면 회수합니다. 데스크톱 부모가 비정상 종료되면 Python/배포 Next가 부모 소실을 감지합니다. 포트 자동 정리는 실행 파일·cwd·열린 전용 marker를 확인한 프로젝트 서버에만 적용합니다.

Python 개발용 인터프리터는 프로젝트 `backend/.python`에 두어 임시 디렉터리 제거에 의존하지 않게 했습니다. 새로운 개발 PC에서는 `uv sync --locked --project backend`가 환경을 구성합니다. 배포 앱은 Python을 자체 포함하며 MLX 환경은 포함하지 않습니다. macOS arm64, 로컬 ad-hoc 코드 서명이며 Developer ID/공증·다른 Mac 실기기 설치 검증은 별도입니다.

## 환경과 검증 결과

확인한 환경: Apple M5 MacBook Pro / 통합 메모리 16GB / arm64 macOS / 여유 디스크 약 245GiB(작업 시작 시) / Ollama 0.33.2. 기존 모델 목록 `gemma4:e4b`, `qwen3.5:4b`, `qwen3:8b`를 유지했습니다. 시스템 Python은 3.14였으므로 호환성을 위해 별도 3.12 환경을 사용합니다.

- 변경 전: Rust 서버 테스트 23개, GUI typecheck, 포트 관리 Node 테스트 6개 통과.
- 변경 후: Python 계약·도구·컨텍스트·실제 PG·worker 취소/환경 격리 테스트 14개, Ruff 검사 통과. 포트 관리 Node 테스트 8개 통과(실제 Python/Node 리스너 종료 포함).
- 실제 Ollama: Python 소스와 최종 PyInstaller 번들에서 활성 모델 일반 채팅·NDJSON 스트리밍·네이티브 유사 파일 읽기 통과. 사용자가 실행한 Ollama로 최종 번들을 재검증했습니다. 별도 임시 루프백 포트의 테스트 API만 종료했으며 사용자 Ollama는 유지합니다. 로컬 ad-hoc 코드 서명 무결성 검사도 통과했습니다.
- 자율 탐색: 모델 응답 fixture로 폴더 재질문 복구·검색·실제 읽기·허위 완료 거부 검증. 실제 `gemma4:e4b`도 임시 프로젝트에서 입력창 요청에 `list_directory → search_files → read_file → finish_exploration`을 실행해 `composer.tsx`를 찾았습니다. 모든 로컬 모델의 장시간 코딩 품질을 보장하는 테스트는 아닙니다.
- GUI typecheck/build, Tauri cargo check, macOS 로컬 번들 빌드 통과. 새 앱 UI에서 기존 대화 10개와 저장된 API 기록 표시를 확인했고 종료 후 두 앱 포트가 닫혔습니다.
- 미실행: 실제 학습·대용량 가중치 다운로드·실제 학습 평가/export·공증·다른 PC 설치. 해당 기능을 성공으로 기록하지 않습니다.

## 백업과 롤백

작업 전 비공개 `.migration-backups/`에 다음을 보관했습니다. 공유하거나 Git에 넣지 마세요.

- `rust-backend-before-python.tar.gz`: 기존 Rust 소스·Cargo 파일·Tauri/실행 스크립트·README/아키텍처 문서.
- `database-before-python.dump`: 기존 `rag_db` 전체 PostgreSQL custom-format 백업. 메시지·스킬 등 비공개 데이터가 들어 있습니다.

현재 데이터는 그대로 유지해 Python 전환만으로 DB 복구는 필요하지 않습니다. 문제 발생 시 우선 앱/서버를 정상 종료하고 백업 tar를 **별도 복구 폴더에** 풀어 기존 파일과 비교합니다. 현재 프로젝트나 DB 위에 바로 덮어쓰지 마세요. tar 목록은 `tar -tzf .migration-backups/rust-backend-before-python.tar.gz`로 확인할 수 있습니다.

구버전 Rust는 컴파일 시의 SQLx migration 목록에 0007이 없어 추가된 이력을 거부할 수 있습니다. Rust 롤백 검증은 백업 dump를 별도 PostgreSQL DB에 `pg_restore`하고, 복구 체크아웃의 `DATABASE_URL`을 그 복구 DB로 지정한 뒤 실행합니다. 원본 `rag_db`를 drop하거나 기존 `_sqlx_migrations` 체크섬을 수정하지 않습니다. 실제 운영 경로·DB를 복구본으로 전환하는 단계는 사용자가 데이터와 새 메시지 보존 범위를 검토한 후 수행합니다.

## 공식 문헌

- [FastAPI lifespan](https://fastapi.tiangolo.com/advanced/events/)
- [httpx 비동기 클라이언트와 스트리밍](https://www.python-httpx.org/async/)
- [uv 프로젝트와 lockfile](https://docs.astral.sh/uv/guides/projects/)
- [PyInstaller 실행·배포 방식](https://pyinstaller.org/en/stable/operating-mode.html)
- [MLX-LM 학습](https://github.com/ml-explore/mlx-lm)
