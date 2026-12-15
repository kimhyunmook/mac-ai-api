# OpenAI SDK

같은 터미널에서 `source ./.env`로 키를 불러오고 Python 환경에 `openai`를 설치합니다.

```python
import os
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8080/v1",
    api_key=os.environ["AI_API_KEY"],
)
model = client.models.list().data[0].id

for chunk in client.chat.completions.create(
    model=model,
    messages=[{"role": "user", "content": "한국어로 짧게 인사해 줘."}],
    stream=True,
):
    if chunk.choices:
        print(chunk.choices[0].delta.content or "", end="", flush=True)
print()

response = client.responses.create(model=model, input="한 문장으로 인사해 줘.", store=False)
print(response.output_text)
```

일반 Chat Completions 응답은 `stream=False`로 요청하고 `choices[0].message.content`에서 읽습니다. Responses API에서 이전 응답을 이어가려면 이력을 `input`에 포함하세요. [아키텍처](../agent.md) · [OpenAI 라우트](../backend/app/api/compat.py)
