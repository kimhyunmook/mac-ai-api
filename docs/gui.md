# Next.js 채팅 화면

[설치와 DB 설정](../README.md)을 마친 뒤 실행하세요. `npm run dev`는 루트와 GUI 폴더에서 모두 NestJS, Python 엔진, Next.js를 함께 시작합니다. 실행한 터미널을 열어 두세요. NestJS가 이미 실행 중이면 README의 `npm run dev:gui` 절차를 사용하세요.

```sh
cd ~/Desktop/back/mac-ai-api/gui
npm run dev
```

[http://127.0.0.1:3000](http://127.0.0.1:3000)을 열어 Ollama에 메시지를 보내세요. Enter로 전송하고 Shift+Enter로 줄을 바꿀 수 있습니다. 대화는 PostgreSQL에 저장됩니다. 왼쪽에서 세션을 열고 각 턴의 [API 요청·응답](sessions.md)을 확인할 수 있습니다. 화면은 운영체제의 밝은 모드와 어두운 모드 설정을 따릅니다. 스킬 선택은 메시지 입력창 아래에 있습니다.

브라우저는 Next.js의 `/api/chat`으로 현재 메시지와 세션 ID를 보냅니다. Next.js가 NestJS의 세션 compose API로 저장된 최근 턴과 요약을 요청하고 실제 채팅 요청으로 중계합니다. NestJS가 이력 조회와 체크포인트를 관리하고 Python이 요약을 생성합니다. 실제 Ollama 요청 본문은 각 턴의 API 기록에서 확인할 수 있습니다. API 무상태와 요약 기준은 [세션·컨텍스트 문서](sessions.md)를 참고하세요. NestJS API 포트를 변경했다면 GUI도 같은 `AI_API_PORT`로 시작하세요. 모델 선택은 NestJS API에서 읽습니다.

## API 훅과 렌더링

브라우저 호출은 [React Query 훅](../gui/app/hooks/)으로 관리합니다. 목록과 상세 조회는 캐시를 공유하며, 채팅 전송 후 현재 세션과 세션 목록을 갱신합니다. 모델 진행 상태는 설치 중일 때만 주기적으로 확인합니다. Next.js의 `app/api` 라우트는 서버에서 인증과 API 전달을 처리합니다.

- [세션 조회와 캐시 갱신](../gui/app/hooks/use-sessions.ts)
- [채팅 스트림과 전송](../gui/app/hooks/use-chat.ts)
- [모델 목록과 설치 상태](../gui/app/hooks/use-models.ts)
- [스킬 조회](../gui/app/hooks/use-skills.ts)

GUI는 `Accept: application/x-ndjson`으로 요청합니다. Next.js는 모델 조회 전에 스트림을 열고 Python의 세션 조회·기억 판단·요약 진행 상황을 전달합니다. 에이전트는 작업 목표를 먼저 알린 뒤 모델 호출 차수와 도구 실행 및 결과를 보냅니다. 서버가 도구를 실행하는 시점은 해당 모델 응답이 완료되고 호출 형식을 확인한 뒤입니다. 도구 없는 일반 응답의 텍스트 조각은 임시로 표시하며 세션에는 최종 답변 한 건만 저장합니다. 작업 목표와 도구 결과는 응답의 `activities`에서 복원합니다.

스트리밍 중에는 진행 중인 답변만 화면 프레임에 맞춰 갱신합니다. 저장된 API 본문은 펼칠 때 렌더링합니다.

### 답변 Markdown

[답변 렌더러](../gui/app/components/chat/message-content.tsx)는 `react-markdown`과 GFM을 사용해 제목·강조·목록·표·코드를 표시합니다. 역할 이름은 `.message-author`, 본문은 `.markdown-body`로 스타일 범위를 분리합니다. 강조는 본문 크기와 색상을 유지하며, 표는 키보드로 접근 가능한 가로 스크롤 영역에 표시합니다. 코드 블록은 언어 이름과 복사 버튼을 제공하고 긴 줄을 채팅 폭 안에서 줄바꿈합니다. 원시 HTML은 실행하지 않습니다.

[OpenAI ChatKit](https://developers.openai.com/ko-KR/api/docs/guides/chatkit)과 [공식 테마 문서](https://developers.openai.com/api/docs/guides/chatkit-themes)의 글꼴·간격·라이트/다크 테마 기준을 참고합니다. 현재는 기존 Ollama API와 Markdown 렌더러에 디자인 원칙을 적용하며 ChatKit SDK나 ChatKit 서버 프로토콜을 사용하지 않습니다.

## GUI 디자인 작업

GUI를 수정하는 에이전트는 [gui/AGENTS.md](../gui/AGENTS.md)를 통해 [gui-ui-design 스킬](../skills/gui-ui-design/SKILL.md)을 읽습니다. 채팅·입력·모델 설정에는 [AI 채팅 패턴](../skills/gui-ui-design/references/ai-chat-patterns.md), 접근성·성능 리뷰에는 [GUI 품질 기준](../skills/gui-ui-design/references/gui-quality.md)을 참고합니다. Mac AI 채팅에서 디자인이나 UI 코드를 검토하려면 스킬 목록에서 `gui-ui-design`을 선택하세요.

- [PostgreSQL 코딩 스킬 사용](coding-skills.md)
- [모델 선택 및 자동 설치](models.md)
- [화면과 대화 상태](../gui/app/components/chat/chat.tsx)
- [화면 스타일](../gui/app/css/globals.css)
- [서버 측 API 연결](../gui/app/api/chat/route.ts)
- [Python·Ollama 아키텍처](../AGENT.md)

GUI는 루프백 주소에 수신하며 맥북에서 테스트하도록 구성되어 있습니다. 외부 기기에서 NestJS API를 호출하는 방법은 [운영 문서](operations.md#외부-기기에서-호출)를 참고하세요.

Tauri 네이티브 앱 실행·패키징과 프로젝트 파일 첨부는 [데스크톱 문서](desktop.md)를 참고하세요.

## 코드·API 기록 복사

각 턴의 API 기록은 접힌 상태에서도 오른쪽 **복사** 버튼으로 요청·응답 전체를 복사할 수 있습니다. 펼친 화면에서는 **전체 복사**, **요청 JSON 복사**, **응답 원문 복사**를 각각 제공합니다. 모델 답변의 코드 블록에도 복사 버튼이 있습니다. 복사에는 화면상 자동 줄바꿈을 넣지 않고 원래 텍스트를 사용합니다. 긴 코드·JSON은 채팅 폭 안에서 줄바꿈하며 높이 제한 없이 대화 스크롤에서 끝까지 볼 수 있습니다.

- [공통 코드 블록과 클립보드 처리](../gui/app/components/code-block.tsx)
- [턴별 상세 정보와 전체 복사](../gui/app/components/chat/sessions.tsx)

## 프로젝트별 기록

선택 폴더가 있으면 해당 폴더의 대화만, 연결을 해제하면 미지정 대화를 포함한 전체 목록을 표시합니다. 목록의 각 대화에는 프로젝트 이름 또는 **프로젝트 미지정**을 표시하며 전체 경로는 툴팁으로 확인할 수 있습니다. 새 대화의 `dir`은 현재 폴더 경로 또는 `null`입니다. 폴더를 바꾸면 이전 대화와 첨부를 새 프로젝트로 넘기지 않습니다. 자세한 DB 구조와 조회 예시는 [프로젝트별 대화](sessions.md#프로젝트-폴더별-대화)를 참고하세요.

## 탐색 결과

읽기 전용 작업은 **탐색 완료**와 **파일 변경 없음**이 함께 표시될 수 있다. API 상세에서 검색 후보와 실제 확인한 파일을 구분한다. 미발견은 검색 범위 안의 결과이며, 근거 없이 답변을 종료하면 탐색 실패로 표시한다. [자율 탐색 구조](autonomous-agent.md)를 참고한다.
