# GUI 품질 기준

- 상호작용에는 기본 HTML 버튼과 입력 요소를 우선 사용한다. 아이콘 버튼에 접근 가능한 이름을 붙이고, 키보드 포커스가 입력창과 고정 영역에 가리지 않는지 확인한다.
- 좁은 화면과 시스템 라이트·다크 모드에서 입력, 모달, 사이드바, 코드 본문을 확인한다. 색상만으로 선택이나 오류 상태를 전달하지 않는다.
- 스트리밍 답변의 잦은 상태 변경이 세션 목록이나 모델 설정의 상태를 불필요하게 갱신하는지 살핀다. 컴포넌트 분리는 실제로 관리하기 쉬워지는 경계를 기준으로 한다.
- GUI 코드 변경 시 프로젝트에서 `npm run typecheck`와 `npm run build`를 실행한다. 요청에 영향을 주는 UI는 실제 전송 또는 모델 선택 경로를 검증한다.

기존 DB 스킬은 목적에 맞게 별도로 선택할 수 있다. `web-design-guidelines`는 접근성과 사용성 리뷰, `vercel-composition-patterns`는 React 인터페이스 설계, `vercel-react-best-practices`는 데이터 로딩과 렌더링 리뷰에 쓴다.

[Vercel Agent Skills](https://vercel.com/docs/agent-resources/skills) · [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) · [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)
