# mac-ai-api

Mac의 Ollama를 NestJS 서비스와 Python AI Engine, Next.js 채팅 화면, Tauri 데스크톱 앱으로 사용하는 로컬 AI 프로젝트입니다. PostgreSQL의 기존 대화·스킬·모델 설정을 유지합니다. 현재 선택 모델은 DB 설정을 따르며, 서버 전환 과정에서 모델을 변경하거나 다운로드하지 않습니다.

## 준비

Python 3.12 환경은 `uv`로 관리합니다. `uv`가 없다면 macOS에서 `brew install uv`로 설치할 수 있습니다. Node.js/npm, Ollama, PostgreSQL이 필요하며 Tauri 개발·빌드에는 Rust/Cargo와 Xcode Command Line Tools가 필요합니다.

```sh
cd ~/Desktop/back/mac-ai-api
uv sync --locked --project ai
cd gui
npm ci
export PATH="$PWD/node_modules/node/bin:$PATH"
npm ci --prefix ../server
npm run build --prefix ../server
```

이번 전환에서는 `ai/.venv`와 프로젝트 안의 Python 3.12를 설치해 두었습니다. 기존 `.env`를 그대로 사용합니다. 새 환경은 [.env.example](.env.example)을 참고해 API 키와 DB 연결을 설정하세요. 비밀 키는 앱 번들에 넣지 않습니다.

Ollama 앱과 PostgreSQL Docker 컨테이너를 먼저 실행하세요. 현재 사용 중인 컨테이너 이름은 `distracted_murdock`입니다. `docker ps -a`로 실제 이름을 확인할 수 있습니다. 이미 실행 중인 Ollama에 `ollama serve`를 중복 실행하지 마세요. 첫 설치 또는 업그레이드 전 [Prisma 전환 및 백업 절차](docs/nest-migration.md)를 따르세요. 앱은 마이그레이션을 자동 실행하지 않습니다.

## 로컬 소유자 로그인

기존 설치를 업데이트할 때는 DB를 백업하고 [마이그레이션 절차](docs/nest-migration.md)에 따라 `server`에서 `npx --no-install prisma migrate deploy`를 실행하세요. `3_owner_login`은 소유자와 로그인 세션 테이블을 추가합니다.

앱 또는 [로그인 화면](http://127.0.0.1:3000/login)에서 처음 한 번 소유자 계정을 만듭니다. 기본 비밀번호는 없습니다. 아이디는 문자·숫자·점·밑줄·하이픈 3~40자, 비밀번호는 12~128자입니다. 기존 대화와 프로젝트를 모두 볼 수 있는 단일 계정이며, 설정 전에는 이 Mac에서 먼저 등록한 사람이 소유자가 되므로 설치 직후 직접 등록하세요.

로그인은 12시간 유지됩니다. AI Studio와 대시보드 상단의 로그아웃으로 현재 세션을 폐기할 수 있습니다. 웹과 데스크톱은 같은 계정을 사용하며 각각 로그인합니다. 비밀번호 재설정 화면은 없습니다. 외부 도구가 루프백 NestJS API를 직접 호출할 때는 기존 API 키가 필요합니다. API 키를 로그인 비밀번호로 사용하지 마세요.

## 루트에서 전체 서버 실행

최초 준비와 DB 마이그레이션을 마친 뒤 프로젝트 루트에서 실행합니다.

```sh
cd ~/Desktop/back/mac-ai-api
npm run dev
```

`gui` 폴더에서도 `npm run dev`는 동일한 전체 서버를 실행합니다. 실행한 터미널을 열어 두세요.

루트 `.env`를 읽고 NestJS를 빌드합니다. NestJS가 Python AI Engine을 실행하고 활성 모델 조회에 응답하면 Next.js를 시작합니다. [웹 GUI](http://127.0.0.1:3000)를 열면 됩니다. NestJS의 기본 주소는 `http://127.0.0.1:8080`이며 Python 포트는 자동으로 할당됩니다.

- 웹 포트는 `PORT=3100 npm run dev`처럼 지정하고 API 포트는 루트 `.env`의 `AI_API_PORT`로 설정합니다.
- `Ctrl+C`로 이 명령이 시작한 서버를 함께 종료합니다. 이미 포트가 사용 중이면 기존 프로세스를 유지하고 실행을 중단합니다.
- PostgreSQL과 Ollama는 별도로 실행합니다. 이 명령은 DB 마이그레이션을 적용하지 않습니다.

## Tauri 앱 실행

폴더 접근이 필요한 경우 웹 실행을 종료한 뒤 루트에서 아래 명령을 사용합니다.

```sh
cd ~/Desktop/back/mac-ai-api
npm run desktop:dev
```

Next.js `127.0.0.1:3000`과 **NestJS API `127.0.0.1:8080`**를 함께 실행합니다. 별도 API 서버를 먼저 실행하지 않아도 됩니다. 포트가 사용 중이면 기존 프로세스를 유지하고 실행을 중단합니다. Ollama·PostgreSQL은 정리 대상이 아닙니다.

프로젝트 `.env`를 읽으며 `AI_API_PORT`로 API 포트를 바꿀 수 있습니다. 폴더를 선택하면 해당 폴더에 한정해 검색·읽기·생성·수정·이동·삭제 도구를 사용할 수 있습니다. 앱은 `Cmd+Q`, 개발 터미널은 `Ctrl+C`로 종료합니다. Python 자식 프로세스도 정리됩니다.

## NestJS API만 실행

```sh
cd ~/Desktop/back/mac-ai-api
set -a
source ./.env
set +a
gui/node_modules/node/bin/node server/dist/server.cjs
```

다른 터미널에서 `curl --fail http://127.0.0.1:8080/health`로 프로세스를 확인합니다. 인증된 `GET /ready`는 PostgreSQL과 Ollama 연결을 확인합니다. API 키는 `Authorization: Bearer ...` 헤더로 보냅니다. 종료는 `Ctrl+C`입니다.

## Next.js만 별도 실행

위 NestJS API를 먼저 실행한 뒤 다른 터미널에서 실행합니다.

```sh
cd ~/Desktop/back/mac-ai-api
set -a
source ./.env
set +a
unset DATABASE_URL HUGGINGFACE_API_KEY DESKTOP_WORKSPACE_TOKEN MCP_EXTERNAL_SERVERS
cd gui
npm run dev:gui
```

[http://127.0.0.1:3000](http://127.0.0.1:3000)을 엽니다. 일반 웹 실행에는 PC 파일 접근 권한이 없으며 Tauri 앱에서 폴더를 선택해야 파일 도구가 활성화됩니다. 프로덕션 웹 실행은 같은 환경에서 `npm run build` 후 `npm run start`입니다.

## macOS 앱 빌드

```sh
cd ~/Desktop/back/mac-ai-api/gui
npm run desktop:bundle-local
```

생성 위치: `gui/src-tauri/target/release/bundle/macos/Mac AI.app`. 표준 Tauri 빌드는 `npm run desktop:build`이며 파일 감시가 제한된 환경에서는 위 로컬 빌드를 사용합니다.

배포 앱은 Python 인터프리터·라이브러리와 Node/Next.js SSR을 포함합니다. 설치 PC의 Python에 의존하지 않습니다. GUI `43127`, NestJS API `43128` 모두 루프백에만 수신합니다. 설정 파일은 `~/Library/Application Support/local.mac-ai.desktop/.env`입니다. 프로젝트 `.env`를 번들에 복사하지 않으므로 기존 DB를 사용할 때는 앱 설정의 `DATABASE_URL`을 확인하세요. 현재 빌드는 이 Mac의 arm64용이며 로컬 ad-hoc 서명입니다. 외부 배포용 Developer ID 서명·공증은 별도입니다.

## 검증

```sh
cd ~/Desktop/back/mac-ai-api
ai/.venv/bin/pytest ai/tests
ai/.venv/bin/ruff check backend
cd gui
npm run typecheck
npm run build
node --test scripts/desktop-ports.test.mjs
cargo check --manifest-path src-tauri/Cargo.toml --locked
```

[서버 분리 문서](docs/nest-migration.md)의 통합 테스트는 별도 임시 DB에서만 실행합니다. 실제 Ollama 호출 검증은 `ai/.venv/bin/python scripts/smoke-python.py`를 사용합니다.

학습은 현재 비활성입니다. Apple M5·16GB에서 Qwen3.5-4B의 실제 MLX LoRA·양자화·라이선스·변환 호환성을 검증하지 않았습니다. 데이터셋 버전 관리와 별도 worker 기반은 구현했으며 대용량 체크포인트 다운로드, 학습, 모델 교체는 실행하지 않았습니다.

## 필요한 문서

- [전체 구조와 기능별 코드](AGENT.md)
- [NestJS 전환과 롤백](docs/nest-migration.md)
- [이전 Python 전환 결과·검증·롤백](docs/python-migration.md)
- [데이터셋·MLX 학습 기반과 제한](docs/training.md)
- [Tauri 실행과 설정](docs/desktop.md)
- [기본 PC 도구와 파일 변경](docs/local-tools.md)
- [스킬과 PostgreSQL](docs/coding-skills.md)
- [세션·컨텍스트 요약](docs/sessions.md)
- [GUI](docs/gui.md) · [Ollama API](docs/ollama.md) · [OpenAI SDK](docs/openai.md) · [Anthropic SDK](docs/anthropic.md)
- [운영·외부 연결](docs/operations.md)

현재 GUI·API는 외부에 공개하지 않습니다. 외부 연결 설정은 별도로 적용해야 합니다.

<!-- comment -->
## AI가 수정한 내용
<!-- comment -->
이 문서는 AI 보조를 통해 여러 번 검토되고 수정되었습니다.


### 에이전트 도구 실행

프로젝트 탐색은 데스크톱에서 선택한 폴더 안에서 진행됩니다. Ollama 네이티브 도구 호출을 사용하며, 실행 전에 등록된 도구와 Pydantic 인자 스키마를 확인합니다. 모델에 전달하는 목록·검색 결과는 `next_offset`으로, 파일 내용은 `next_start_line`으로 이어서 조회할 수 있습니다. 같은 파일 페이지를 다시 요청하면 현재 revision을 확인한 뒤 이미 전달한 내용을 재사용합니다.

실행 한도는 `AI_TOOL_ROUNDS`(기본 15), `AI_TOOL_CALLS`(32), `AI_AGENT_TIMEOUT_SECONDS`(600), `AI_TOOL_TIMEOUT_SECONDS`(10)으로 조정합니다. 도구 한도에 도달해도 확인된 파일 근거와 변경 내역은 응답에 남습니다. 진행 중인 파일 시스템 작업은 안전한 종료까지 기다리므로 타임아웃 반환이 늦어질 수 있습니다. 터미널과 MCP는 별도 권한·실행 경계가 필요한 확장 단계입니다.
