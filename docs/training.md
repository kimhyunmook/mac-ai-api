# 데이터셋과 학습 기반

이번 전환은 Python API와 데이터·작업 관리 기반을 제공합니다. **실제 MLX 학습, 재개, base/adapter 비교 평가, GGUF 변환, Ollama 등록은 검증 전까지 비활성입니다.** `GET /api/training/capabilities`가 사유를 반환합니다. `AI_TRAINING_ENABLED=true`만으로 검증 제한을 우회하지 않습니다.

확인된 PC는 Apple M5 MacBook Pro, 통합 메모리 16GB입니다. 현재 활성 Ollama 모델은 DB의 `gemma4:e4b`이며 변경하지 않았습니다. 별도 학습 후보로 문서에 제시된 `Qwen/Qwen3.5-4B`는 원본 config의 `qwen3_5` 구조를 확인했지만 로컬 가중치·라이선스·MLX LoRA 동작·변환 호환성은 확인하지 못했습니다. Ollama의 GGUF를 MLX 학습 입력으로 사용하지 않습니다. 초기 full-precision 4B worker는 보수적으로 총 24GiB / 가용 16GiB 이상을 요구하며 이 Mac의 양자화 LoRA 적합성은 후속 검증이 필요합니다.

## API

모든 경로에 기존 Bearer API 키가 필요합니다. 파일 경로를 임의 실행 인자로 받지 않으며 모델·인터프리터 경로는 신뢰된 서버 설정에서만 가져옵니다.

| 경로 | 현재 동작 |
| --- | --- |
| `GET /api/datasets` | 데이터셋 목록 |
| `POST /api/datasets` | 등록, JSONL train/valid/test 파일과 DB 메타데이터 생성 |
| `POST /api/datasets/{id}/versions` | 동일 데이터셋의 새 불변 버전 생성; 내용이 같으면 기존 버전 반환 |
| `POST /api/datasets/{id}/validate` | 최신 버전의 파일 해시·행 형식·중복·분리 검증 |
| `GET /api/training/capabilities` | 실제 환경 검사 및 비활성 사유 |
| `POST /api/training/jobs` | 검증된 환경과 명시 확인 필요; 현재 409로 차단 |
| `GET /api/training/jobs` / `/{id}` | 작업 목록·상태·측정된 메트릭 |
| `GET /api/training/jobs/{id}/logs` | 마지막 64KiB 실제 로그 |
| `GET /api/training/jobs/{id}/events` | SSE 작업 상태·로그 스냅샷 |
| `POST /api/training/jobs/{id}/cancel` | 실행 중인 이 서버의 작업 취소 요청; worker가 자식 종료·회수 |
| `POST /api/training/jobs/{id}/resume`, `/evaluate`, `/export` | 미검증 기능임을 명시하고 409 반환 |
| `GET /api/trained-models` | 성공한 실제 어댑터의 버전·해시; 활성 모델 자동 교체 없음 |

GUI에 학습 대시보드는 추가하지 않았습니다. 기존 채팅 테스트 GUI는 그대로 유지하며 신규 API를 향후 React Query 훅에서 연결할 수 있습니다. 상태나 loss를 가짜 값으로 표시하지 않습니다.

## 데이터셋 형식

등록 본문 예시:

```json
{
  "name": "프로젝트 관리 대화",
  "seed": 42,
  "rows": [
    {"messages":[{"role":"user","content":"지연 원인 확인 방법"},{"role":"assistant","content":"담당자와 장애 요인, 영향 범위를 확인합니다."}]},
    {"messages":[{"role":"user","content":"우선순위 결정 방법"},{"role":"assistant","content":"사용자 영향과 의존성, 기한을 비교합니다."}]},
    {"messages":[{"role":"user","content":"회고 준비 방법"},{"role":"assistant","content":"결과와 원인, 다음 행동을 정리합니다."}]}
  ]
}
```

`rows`는 최소 3개 고유한 대화를 요구하며 seed로 재현 가능한 train/valid/test 분리를 만듭니다. 대규모 데이터에서는 약 80/10/10 비율이며 작은 데이터도 세 분리 각각 최소 한 행을 확보합니다. 직접 분리하려면 `rows` 대신 `splits: {train: [...], valid: [...], test: [...]}`를 보냅니다.

선택적인 첫 system 메시지 뒤 user/assistant 교대, 비어 있지 않은 내용, 마지막 assistant, 행/메시지/바이트 제한을 검사합니다. 같은 행이 분리 간 중복되면 거부합니다. 이메일·일부 전화번호·주민번호·비밀 키 패턴을 탐지하며 **수동 개인정보 검토를 대체하지 않습니다**. 토큰 길이는 메타데이터에 미검증으로 표시하고 학습 직전 실제 로컬 tokenizer/chat template로 재검사합니다. 초과 행을 조용히 잘라 학습하지 않습니다. 데이터를 외부로 전송하지 않습니다.

## 저장·실행 정책

기본 위치는 `~/Library/Application Support/local.mac-ai.desktop/data`입니다. `AI_DATA_DIR`로 변경할 수 있습니다. PostgreSQL `mac_ai.datasets`, `dataset_versions`, `training_jobs`, `trained_model_versions`에는 버전·해시·하이퍼파라미터·상태·시각을 저장합니다. JSONL/체크포인트/로그는 앱 데이터 디렉터리에 비공개 권한으로 저장합니다. 데이터셋은 작업 생성 시 재검증 후 작업 폴더로 스냅샷합니다.

worker는 별도의 신뢰된 MLX 환경(`AI_TRAINING_PYTHON`)과 로컬 체크포인트(`AI_TRAINING_MODEL_DIR`)를 사용합니다. API용 `.venv`에 MLX/Torch/Transformers를 선제 설치하지 않습니다. 라이브러리 설치·대용량 체크포인트 다운로드·라이선스 확인과 모델별 실행 검증은 후속 단계입니다. MLX는 배포 앱에 포함하지 않았습니다.

프로세스 인자는 배열로 전달하며 shell을 사용하지 않습니다. tokenizer의 `local_files_only=True`, `trust_remote_code=False`, offline 환경으로 원격 다운로드·모델 코드 실행을 막습니다. API/DB 비밀 환경변수는 worker에서 제거합니다. 초기값은 batch 1, gradient accumulation 4, LoRA rank 8이고 iterations/sequence length/learning rate/seed는 Pydantic으로 제한합니다.

작업은 DB의 부분 UNIQUE 인덱스로 하나만 활성화됩니다. `queued → running → succeeded/failed` 또는 `cancelling → cancelled`, 앱 종료·소유 프로세스 소실 시 `interrupted`로 기록합니다. 실행 전 메모리를 검사하고 Ollama에 모델이 로드되어 있으면 사용자가 직접 해제하도록 요청합니다. 사용자 모델을 자동 종료하지 않습니다. 작업 중 추론 슬롯을 점유해 메모리 경쟁을 제한합니다. 앱 종료는 학습을 중단하고 자식을 회수하며 자동 재개하지 않습니다. 고아 worker는 부모 소실을 감지해 토큰 검사·MLX 자식도 정리합니다.

학습 로그에서 파싱할 수 있는 iteration/loss만 저장합니다. GPU 통합 메모리·정확도·한국어 품질·회귀 점수를 임의 생성하지 않습니다. 학습 손실만으로 모델 품질을 판정하지 않습니다. 향후 동일한 test 분리와 추론 조건에서 base/adapter 비교, 지침 준수·한국어 품질·회귀 검증을 통과한 뒤 별도 이름으로 export와 smoke test를 하고 사용자 승인 후 활성 모델을 변경해야 합니다.

## 공식 참조

- [MLX-LM 프로젝트와 LoRA 예제](https://github.com/ml-explore/mlx-lm)
- [현재 MLX-LM LoRA 설정 구현](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/lora.py)
- [Qwen3.5-4B 원본 모델](https://huggingface.co/Qwen/Qwen3.5-4B)
- [원본 모델 config](https://huggingface.co/Qwen/Qwen3.5-4B/blob/main/config.json)

이 링크의 존재나 Python 서버 전환을 실제 모델 학습·호환성 검증 완료로 해석하지 않습니다.
