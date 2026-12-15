# 맥북 Ollama 호출

호출한 기기에서 Python 게이트웨이로 요청을 보내면, 맥북에서 실행 중인 Ollama가 `qwen3.5:4b`로 직접 응답을 생성합니다. OpenAI·Anthropic 호환 경로를 사용할 때도 추론 서버와 모델은 동일합니다. 두 회사의 SDK는 요청 형식에 맞춰 사용할 수 있습니다.

```text
외부 기기 → Tailscale HTTPS → Python (8080) → 맥북 Ollama (127.0.0.1:11434)
```

## Ollama 형식으로 호출

서버를 실행한 프로젝트에서는 `source ./.env`로 키를 불러오세요. 외부 기기에서는 같은 키를 `AI_API_KEY` 환경 변수로 설정하고, [외부 연결 설정](operations.md#외부-기기에서-호출)에서 발급된 HTTPS 주소를 사용하세요.

```sh
AI_API_URL=http://127.0.0.1:8080
curl --fail-with-body "$AI_API_URL/api/chat" \
  -H "Authorization: Bearer $AI_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen3.5:4b","messages":[{"role":"user","content":"한국어로 인사해 줘."}],"stream":false,"think":false}'
```

답변은 `message.content`에 들어 있습니다. 줄 단위 JSON 스트리밍은 `"stream":true`와 `curl -N`을 사용하세요. 대화를 이어갈 때는 이전 메시지도 `messages` 배열에 포함하세요. 다른 설치 모델을 쓰려면 Python 서버 시작 전에 `OLLAMA_MODEL`을 설정하고 요청의 `model`도 같은 이름으로 바꾸세요.

[앱 구조](../agent.md) · [Ollama 라우트](../backend/app/api/compat.py) · [Ollama Chat API](https://docs.ollama.com/api/chat)
