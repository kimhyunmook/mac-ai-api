# AI 채팅 패턴

| 화면 | Mac AI에서 적용할 기준 |
| --- | --- |
| 채팅 | 세션과 새 대화는 사이드바에 두고, 헤더에는 현재 모델을 표시한다. 대화 본문과 입력창을 시각적으로 구별한다. |
| 입력창 | 작성, 전송 또는 생성 중지, 스킬 선택을 한 영역에 둔다. Enter 전송과 Shift+Enter 줄바꿈을 유지하고 한글 조합 중에는 전송을 보류한다. |
| 대화 | 모델의 진행·오류·완료 상태를 알아볼 수 있게 한다. 사용자가 위쪽을 읽고 있으면 그 위치를 유지하고, 하단으로 돌아오면 새 답변을 따라간다. |
| API 테스트 | 원문은 턴별로 펼치며 경로와 상태 코드를 함께 제시한다. 펼친 긴 JSON과 NDJSON은 대화 영역 안에서 끝까지 읽을 수 있게 한다. |
| 모델 설정 | 현재 선택, 설치 여부, 용량, 전환 중 상태의 의미를 구분한다. 외부 엔진의 조회 가능 여부와 채팅에 실제로 쓰는 모델을 혼동하지 않게 한다. |

Anthropic `frontend-design`은 비주얼 방향을 잡는 데, shadcn/ui AI Elements는 대화와 입력 상태의 패턴을 점검하는 데 참고한다. Mac AI의 정보 구조와 CSS 토큰에 맞게 적용한다.

답변 타이포그래피와 테마는 [OpenAI ChatKit 공식 테마 문서](https://developers.openai.com/api/docs/guides/chatkit-themes)도 참고한다. 역할 이름과 Markdown 강조의 CSS 범위를 분리하고 강조는 본문 크기·색상을 유지한다. ChatKit SDK 도입은 별도 서버 프로토콜 통합이 필요하므로 디자인 참고와 구분한다.

[Anthropic Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) · [shadcn/ui AI Elements](https://ui.shadcn.com/docs/ai-elements) · [Prompt Input](https://ui.shadcn.com/docs/ai-elements/base/prompt-input)
