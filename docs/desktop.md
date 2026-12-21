# Tauri 데스크톱 앱

기존 React·Next.js 채팅을 Tauri 2의 macOS WebView에 표시한다. SSR, `app/api`, 스트리밍 기록, 컨텍스트 요약이 있으므로 정적 export 대신 Next.js standalone 서버와 Node 실행 파일, Python API 바이너리를 앱 리소스로 함께 묶는다. 기존 웹 GUI도 계속 실행할 수 있다.

## 실행과 빌드

```sh
cd ~/Desktop/back/mac-ai-api/gui
npm ci
npm run desktop:dev
```

개발 명령은 Python 가상환경을 준비하고 Next.js를 127.0.0.1:3000에서 시작한다. Tauri가 루트 `.env`를 읽고 Python API를 시작한다. 실행 래퍼가 Tauri CLI 시작 전에 기존 프로젝트의 GUI `3000`과 설정된 Python API 포트를 정리한다. 18초의 정상 종료 대기 후에도 수신 중이면 강제 종료하고 포트 해제를 확인한다. 다른 프로그램이 사용하는 포트이면 프로세스 정보를 안내하고 중단한다. Ollama와 PostgreSQL은 사용자가 별도로 실행한다.

```sh
npm run desktop:build
```

공식 Tauri CLI의 파일 감시를 사용할 수 없는 제한 환경에서는 macOS 로컬 패키징 명령을 사용한다.

```sh
npm run desktop:bundle-local
```

결과: `gui/src-tauri/target/release/bundle/macos/Mac AI.app`. 로컬 패키지는 ad hoc 서명이며 다른 컴퓨터에 배포하려면 Apple Developer 서명·공증이 필요하다. 로컬 패키징은 현재 macOS/CPU 아키텍처용이다.

앱은 번들 내부의 Node와 Python API를 실행한다. 패키지 실행 시 GUI는 `127.0.0.1:43127`, Python은 `127.0.0.1:43128`을 쓴다. 사용 중인 포트가 있으면 시작을 실패시킨다. 앱 종료 시 자신이 생성한 두 프로세스를 종료한다. Ollama·Docker는 앱의 자식 프로세스가 아니다.

## 패키지 설정

패키지 앱 설정 경로는 macOS의 `~/Library/Application Support/local.mac-ai.desktop/.env`다. PostgreSQL 세션·스킬을 쓰려면 이 파일에 `DATABASE_URL=...`을 넣는다. 기본 컨텍스트는 `AI_CONTEXT_TOKENS=65536`, 생성 상한은 `AI_MAX_OUTPUT_TOKENS=8192`, 도구 라운드는 `AI_TOOL_ROUNDS=24`, 모델 호출 타임아웃은 `AI_REQUEST_TIMEOUT_SECONDS=600`이다. [큰 작업용 할당](sessions.md#큰-작업용-할당)에서 범위와 우선순위를 확인한다. 개발 프로젝트 `.env`는 배포 앱에 복사하지 않는다. API 키를 따로 지정하지 않으면 앱 시작마다 무작위 키를 생성해 두 자식 서버에만 전달한다.

## 프로젝트 파일 접근과 변경

1. 앱 사이드바에서 **프로젝트 폴더 선택**을 누른다.
2. 네이티브 폴더 선택창에서 읽을 프로젝트를 고른다.
3. 디렉터리를 탐색하거나 파일 이름으로 검색한다.
4. 파일을 클릭해 다음 메시지에 첨부하고 질문을 보낸다.

첨부 파일의 경로와 내용이 사용자 메시지에 포함되어 Ollama에 전달되고 대화 DB에도 저장된다. 모델은 첨부 파일 외에도 선택 폴더 안에서 기본 도구를 호출해 검색·읽기와 파일 생성·부분 수정·이동·삭제·복원을 수행할 수 있다. [기본 PC 도구](local-tools.md)를 참고한다. 터미널 실행, 화면 캡처, 마우스·키보드 제어는 구현하지 않았다.

Python이 선택한 폴더를 메모리에 유지한다. 절대 경로·상위 경로 이동과 폴더 밖으로 나가는 symlink를 차단한다. 숨김 경로, `.env`, `.git`, `.pem`, `.key`, `node_modules`, `target`, `dist`는 제외한다. 검색은 gitignore를 적용하고 최대 10,000개 항목을 순회해 30개 결과를 반환한다. 텍스트 읽기는 UTF-8 64 KiB, UI 첨부는 4개·총 80,000자까지다. 모델 컨텍스트가 더 작으면 기존 컨텍스트 제한 오류를 표시한다.

## 파일별 진입점

| 기능 | 파일 |
| --- | --- |
| 개발 실행 전 포트 정리 | [desktop-dev.mjs](../gui/scripts/desktop-dev.mjs), [desktop-ports.mjs](../gui/scripts/desktop-ports.mjs) |
| 앱 실행·로컬 서버·종료 | [main.rs](../gui/src-tauri/src/main.rs) |
| 폴더 선택·해제·범위 등록·조회 | [workspace.rs](../gui/src-tauri/src/workspace.rs) |
| 창과 패키지 설정 | [tauri.conf.json](../gui/src-tauri/tauri.conf.json) |
| 로컬 페이지 IPC 권한 | [desktop.json](../gui/src-tauri/capabilities/desktop.json) |
| 파일 UI·React Query | [workspace-panel.tsx](../gui/app/components/chat/workspace-panel.tsx) |
| 채팅 첨부 | [chat.tsx](../gui/app/components/chat/chat.tsx) |
| Node·Next·Python 리소스 준비 | [prepare-desktop.mjs](../gui/scripts/prepare-desktop.mjs) |
| 로컬 macOS 패키지 | [bundle-local.mjs](../gui/scripts/bundle-local.mjs) |

Tauri IPC는 앱 main 창의 지정된 loopback URL에만 허용한다. WebView의 최상위 외부 사이트 이동은 차단한다. 원격 콘텐츠에 일반 파일시스템·셸 플러그인 권한을 부여하지 않고 위의 제한된 Rust 명령만 등록한다.

공식 참고: [Next.js 연결과 SSR 제약](https://v2.tauri.app/start/frontend/nextjs/) · [앱 리소스 번들링](https://v2.tauri.app/develop/resources/) · [Rust 명령 호출](https://v2.tauri.app/develop/calling-rust/) · [Capabilities](https://v2.tauri.app/security/capabilities/)

선택 폴더에서는 AI의 파일 CRUD가 허용되며 수정·삭제 전 `.mac-ai-history`에 백업한다. AI의 폴더 접근은 사이드바 **폴더 연결 해제**로 해제합니다. 기본 도구는 DB 스킬 선택 없이 Tauri 채팅에서 제공됩니다.

## 폴더 선택 ACL 오류

`Command select_workspace not allowed by ACL`은 macOS 파일 권한 오류가 아니라 Tauri 명령 ACL 거부다. [build.rs](../gui/src-tauri/build.rs)에서 5개 workspace 명령의 permission manifest를 생성하고 [desktop.json](../gui/src-tauri/capabilities/desktop.json)에서 main 창의 지정된 loopback URL에 `allow-select-workspace`, `allow-clear-workspace`, `allow-list-workspace`, `allow-search-workspace`, `allow-read-workspace-file`을 명시한다. `core:default`만으로는 원격 loopback 페이지의 사용자 정의 명령 접근을 구성하지 못한다.

권한 변경은 실행 파일에 반영되므로 개발 앱은 종료 후 `npm run desktop:dev`로 재실행한다. 패키지 앱은 `npm run desktop:bundle-local`로 재빌드한 앱을 완전히 종료 후 다시 실행한다. 브라우저 새로고침만으로는 이전 바이너리의 ACL이 바뀌지 않는다.

## 파일 요청 권한

`authorize_workspace_request`는 main 웹뷰의 Tauri ACL 명령입니다. 네이티브가 비공개 토큰으로 Python의 `/api/local/ticket`에서 일회용 권한을 발급받아 반환합니다. 채팅 훅은 요청마다 새 티켓을 받고 Next.js가 해당 티켓을 Python에 헤더로 전달합니다. 티켓은 60초 안에 한 번만 사용할 수 있으며 폴더 변경·해제 시 무효화됩니다. 티켓은 요청/응답 기록에 넣지 않습니다. 일반 브라우저·API 키 호출에는 PC 파일 도구를 제공하지 않습니다. 앱 변경 후에는 GUI와 Python을 함께 재시작해야 새 ACL과 요청 계약이 적용됩니다.
