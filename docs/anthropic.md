# Anthropic SDK

같은 터미널에서 `source ./.env`로 키를 불러오고 Python 환경에 `anthropic`을 설치합니다.

```python
import os
from anthropic import Anthropic

client = Anthropic(
    base_url="http://127.0.0.1:8080",
    api_key=os.environ["AI_API_KEY"],
)
with client.messages.stream(
    model="qwen3.5:4b",
    max_tokens=256,
    messages=[{"role": "user", "content": "한국어로 짧게 인사해 줘."}],
) as stream:
    for text in stream.text_stream:
        print(text, end="", flush=True)
print()
```

일반 응답은 같은 인자로 `client.messages.create()`를 호출해 `content` 블록에서 읽습니다. SDK는 `anthropic-version` 헤더를 설정합니다. 직접 HTTP로 호출할 때는 이 헤더와 함께 `x-api-key` 또는 Bearer 키를 보내세요. [아키텍처](../agent.md) · [Anthropic 라우트](../backend/app/api/compat.py)
