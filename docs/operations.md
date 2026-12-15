# 실행과 외부 연결

| 변수 | 설명 |
| --- | --- |
| `AI_API_KEY` | 공백 없는 32자 이상의 출력 가능한 ASCII 문자열. 프로젝트의 `.env`에서 불러옵니다. |
| `OLLAMA_MODEL` | 허용할 Ollama 모델 이름. 기본값 `qwen3.5:4b`. |
| `AI_API_PORT` | Python 수신 포트. 기본값 `8080`. |

## 외부 기기에서 호출

맥북과 호출 기기를 같은 Tailscale 네트워크에 연결합니다. Python 서버가 실행 중일 때 맥북의 다른 터미널에서 다음 명령을 실행합니다.

```sh
tailscale serve --bg http://127.0.0.1:8080
```

Ollama 형식을 쓰는 외부 기기는 출력된 주소의 [`/api/chat`](ollama.md)에 요청합니다. OpenAI SDK의 `base_url`에는 출력된 HTTPS 주소 뒤에 `/v1`을 붙이고, Anthropic SDK에는 출력된 HTTPS 주소를 그대로 넣습니다. 맥북이 깨어 있고, Ollama와 Python 서버가 실행 중이어야 합니다. [Tailscale Serve 문서](https://tailscale.com/docs/reference/tailscale-cli/serve)

## 기존 API

```sh
source ./.env
curl --fail-with-body http://127.0.0.1:8080/chat \
  -H "Authorization: Bearer $AI_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"한 문장으로 인사해 줘."}'
```

응답의 `message.content`에서 답변을 읽습니다.

## 문제 해결

- 연결 불가이면 `/health`의 응답과 Python 실행 터미널을 확인합니다. 기본 경로 `/`는 404를 반환합니다.
- `401`이면 호출 측 키가 서버 키와 일치하는지 확인합니다.
- `429`이면 진행 중인 생성 요청을 완료하거나 스트림을 닫은 뒤 다시 호출합니다.
- `502` 또는 `504`이면 `curl http://127.0.0.1:11434/api/version`으로 Ollama의 상태를 확인하고 Python 로그를 확인합니다.
