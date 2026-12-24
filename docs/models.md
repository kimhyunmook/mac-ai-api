# 모델 설정

채팅 헤더의 현재 모델을 눌러 모델 설정을 엽니다. 설치된 모델은 **선택**, 없는 모델은 **설치 후 선택**을 누르세요. 모델 다운로드 중에는 기존 모델로 계속 채팅할 수 있고, 새 모델을 메모리에 불러온 뒤 다음 요청부터 사용합니다. 전환은 이 Python 서버의 모든 채팅과 호환 API에 적용되며 마지막 선택은 재시작 후에도 유지됩니다.

## 카탈로그와 메모리

Ollama 공식 라이브러리에서 확인한 로컬 태그 21개를 `mac_ai.model_catalog`에 등록합니다. 범용, 코딩, 추론용의 대표 태그를 수록했습니다. 각 행의 다운로드 크기와 RAM은 비교용 근사치입니다. 프로젝트의 기본 RAM 기준은 이 맥의 16GB이며, 기준을 넘는 모델은 목록에서 비교할 수 있습니다. 다른 호스트에서 사용할 경우 Python 시작 전에 `AI_MODEL_RAM_GB`를 실제 RAM에 맞춰 설정하세요. [Ollama 모델 목록](https://ollama.com/library)

## 전환과 실패 처리

1. Python의 인증된 `GET /api/model-settings`가 DB 카탈로그, 활성 모델, 작업 상태, Ollama의 로컬 설치 목록을 반환합니다. `GET /api/model-settings/active`는 대화 요청에 사용할 모델을 반환합니다. [Ollama 설치 목록](https://docs.ollama.com/api/tags)
2. `POST /api/model-settings`가 DB 등록 태그와 메모리 기준을 검사하고 한 개의 백그라운드 작업을 실행합니다. 모델이 없으면 Ollama의 pull API를 호출하며 표시되는 진행률은 현재 다운로드 파일 기준입니다. [Ollama 설치 API](https://docs.ollama.com/api/pull)
3. 기존 생성 요청이 끝나면 빈 채팅 요청으로 모델을 불러옵니다. 성공한 뒤에만 `mac_ai.model_settings`와 활성 모델을 바꿉니다. 실패 시 이전 모델로 계속 채팅할 수 있습니다. 다운로드 작업의 상태는 Python 프로세스 메모리에 있습니다. [Ollama 모델 로드](https://docs.ollama.com/faq#how-can-i-preload-a-model-into-ollama-to-get-faster-response-times)
4. 스킬 요청은 모델의 도구 호출 지원 여부를 확인합니다. 도구 호출을 지원하는 모델에서 DB 참조 문서를 도구로 읽을 수 있습니다. [Ollama 모델 정보](https://docs.ollama.com/api/show)

- [DB 카탈로그와 활성 모델 저장](../server/prisma/migrations/0_legacy/migration.sql#L72)
- [Python 모델 설정 API](../backend/app/services/models.py)
- [다운로드, 진행 상태, 전환](../backend/app/services/models.py)
- [Next.js 모델 설정 화면](../gui/app/components/models/model-settings.tsx)

## 다른 로컬 엔진

모델 설정에는 LM Studio, llama.cpp, MLX LM 탭도 있습니다. DB의 `mac_ai.runtime_model_catalog`에는 엔진별 추천 모델과 모델 원본 링크가 들어 있습니다. 서버가 실행 중이면 각 엔진의 OpenAI 호환 `GET /v1/models` 응답에서 제공 모델을 표시합니다.

| 엔진 | 이 프로젝트가 확인할 로컬 포트 | Python 환경 변수 |
| --- | --- | --- |
| [LM Studio](https://lmstudio.ai/docs/developer/openai-compat/models) | 1234 | `AI_LM_STUDIO_PORT` |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/server) | 8083 | `AI_LLAMA_CPP_PORT` |
| [MLX LM](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md) | 8084 | `AI_MLX_LM_PORT` |

llama.cpp와 MLX LM은 NestJS 서버의 8080번 포트와 겹치지 않도록 위 포트에서 실행하거나 사용 중인 포트를 환경 변수로 지정하세요. 이 화면은 연결 상태와 모델 목록을 조회합니다. 자동 설치와 채팅 전환은 현재 Ollama 탭에서 지원합니다.

- [엔진별 추천 모델 DB](../server/prisma/migrations/0_legacy/migration.sql#L115)
- [로컬 서버 모델 조회](../backend/app/services/models.py)
- [엔진별 모델 탭](../gui/app/components/models/runtime-models.tsx)
