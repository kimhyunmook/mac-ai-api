# GUI 작업 지침

`gui/`에서 화면 구성, 스타일, 채팅 상호작용, 사이드바, 모델 설정을 변경하기 전에 [GUI UI 디자인 스킬](../skills/gui-ui-design/SKILL.md)을 읽고 적용한다. 스킬에서 현재 작업과 관련된 참조만 연다.

작업 파일과 실행 방법은 [GUI 문서](../docs/gui.md), API와 DB 구조는 [프로젝트 아키텍처](../agent.md)를 참고한다.

## 공통 선택 입력

GUI의 단일 선택 드롭다운은 공통 [Select](app/components/select.tsx)를 사용한다. 기본 `<select>`와 화면별 드롭다운 구현은 사용하지 않는다. `label`과 고유한 문자열 `value`를 가진 `options`를 전달한다. 상태를 관리할 때는 `value`와 `onValueChange`를 함께 사용하고, 폼 제출에는 `name`을 지정한다. 필수 선택은 제출 전에 유효한 값인지 검사한다. 키보드 조작과 모달 안에서의 동작을 확인한다.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
