import { QueryDetails } from "../query-details";
import type { Capabilities } from "../../training/data";
import { trainingNotices, useTrainingNotices } from "../../training/notice-preferences";
import { CodeBlock } from "../code-block";
import styles from "./css/training.module.css";

const gib = 1024 ** 3;

function memory(value: number | null | undefined, minimum: number) {
  const format = (bytes: number) => (bytes / gib).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + " GiB";
  if (value == null) return `측정값 없음 · 최소 ${format(minimum)}`;
  const gap = minimum - value;
  return `현재 ${format(value)} · 최소 ${format(minimum)}` +
    (gap > 0 ? ` · ${gap < gib / 100 ? "0.01 GiB 미만" : format(gap)} 부족` : "");
}

const otherChecks = [
  ["MLX training requires", "실행 플랫폼", "Apple Silicon Mac에서 macOS용 학습 서버를 실행해야 합니다."],
  ["Installed mlx-lm", "MLX-LM 모델 지원", "설치한 mlx-lm에서 qwen3_5 모델 모듈을 찾지 못했습니다. 해당 모듈을 지원하는 환경을 지정하세요."],
  ["MLX-LM environment", "Python 실행 검사", "지정한 Python으로 mlx-lm 버전과 모델 모듈을 확인하지 못했습니다. 실행 권한, 패키지 설치 여부와 10초 내 응답 여부를 확인하세요."],
  ["Only the explicitly", "모델 구조", "config.json의 model_type이 qwen3_5 또는 qwen3_5_text여야 합니다."],
  ["Training chat", "채팅 템플릿", "tokenizer_config.json의 chat_template 또는 chat_template.jinja 파일이 필요합니다."],
  ["Tokenizer or", "토크나이저와 가중치", "체크포인트 폴더에 tokenizer.json과 safetensors 가중치 파일이 필요합니다."],
  ["Quantized LoRA", "양자화 모델", "현재 학습 서버는 양자화된 체크포인트로 LoRA 학습을 지원하지 않습니다."],
  ["Checkpoint metadata", "체크포인트 메타데이터", "config.json과 tokenizer_config.json이 읽을 수 있는 JSON 객체인지 확인하세요."],
  ["Unified memory", "메모리 측정 실패", "시스템 메모리를 확인할 수 없습니다. 서버 실행 환경을 확인하고 다시 검사하세요."],
];

function explain(reason: string, data: Capabilities) {
  const d = data.diagnostics;
  const notice = trainingNotices.find(item => reason.startsWith(item.prefix));
  const id = reason.startsWith("Available memory") ? "available" : notice?.id;
  const title = notice?.title ?? "";
  switch (id) {
    case "compatibility":
      return { id, title, current: "서버에서 학습 실행을 일괄 차단 중",
        help: "현재 버전은 MLX LoRA 실행, 체크포인트 라이선스와 내보내기 호환성이 미검증 상태입니다. 다른 조건을 모두 충족해도 서버 구현에서 이 제한을 해제하기 전까지 학습할 수 없습니다." };
    case "opt-in":
      return { id, title, current: "AI_TRAINING_ENABLED 꺼짐",
        help: "학습 환경 설정에서 허용을 선택할 수 있습니다. 호환성과 메모리 검사는 계속 적용됩니다." };
    case "python":
      return { id, title, current: d?.python === "missing" ? "설정한 경로에 Python 파일이 없음" : d ? "경로 미설정" : "경로 미설정 또는 파일 없음",
        help: "AI_TRAINING_PYTHON에 mlx-lm이 설치된 별도 환경의 Python 실행 파일 절대 경로를 지정하세요. 가상환경 폴더가 아닌 bin/python까지 포함해야 합니다." };
    case "checkpoint":
      return { id, title, current: d?.checkpoint === "missing" ? "설정한 경로에 모델 폴더가 없음" : d ? "폴더 미설정" : "경로 미설정 또는 폴더 없음",
        help: "AI_TRAINING_MODEL_DIR에 Qwen3.5 학습용 가중치와 토크나이저가 있는 로컬 폴더를 지정하세요. Ollama의 GGUF 파일과 등록한 데이터셋은 체크포인트로 사용할 수 없습니다." };
    case "memory":
      return { id, title, current: memory(data.memory_bytes, d?.min_total_bytes ?? 24 * gib),
        help: "4B 전체 정밀도 LoRA에 적용되는 기준입니다. 앱을 닫아도 총 용량은 늘지 않습니다. 메모리가 적다면 여기서 데이터를 검증한 뒤 다른 기기에서 학습하거나, 별도 MLX 환경에서 작은 모델이나 4비트 QLoRA를 검토하세요. 이 서버는 두 방식을 아직 지원하지 않습니다." };
    case "available":
      return { id, title: "사용 가능한 메모리", current: memory(d?.available_bytes, d?.min_available_bytes ?? 16 * gib),
        help: "실행 직전에 다시 확인하는 가용 용량입니다. 사용하지 않는 앱과 모델을 종료한 뒤 재검사하세요." };
    default: {
      const check = otherChecks.find(([prefix]) => reason.startsWith(prefix));
      return { id, title: check?.[1] ?? "추가 실행 조건", current: check?.[2] ?? reason,
        help: d?.missing_files.length && /^(Checkpoint metadata|Tokenizer or)/.test(reason)
          ? "누락된 파일 · " + d.missing_files.join(", ") : "" };
    }
  }
}

export function TrainingDiagnostics({ data, pending, refresh }: {
  data: Capabilities; pending: boolean; refresh: () => void;
}) {
  const hidden = useTrainingNotices();
  const checks = data.reasons.map(reason => explain(reason, data));
  const isHidden = (id?: string) => hidden.has(id === "available" ? "memory" : id ?? "");
  const hiddenCount = checks.filter(check => isHidden(check.id)).length;
  const d = data.diagnostics;
  const report = [
    `[MODEL] ${data.base_checkpoint} · ${data.platform}`,
    `[RAM] ${memory(data.memory_bytes, d?.min_total_bytes ?? 24 * gib)}`,
    `[AVAILABLE] ${memory(d?.available_bytes, d?.min_available_bytes ?? 16 * gib)}`,
    ...(d ? [`[AI_TRAINING_ENABLED] ${d.training_enabled}`, `[AI_TRAINING_PYTHON] ${d.python}`, `[AI_TRAINING_MODEL_DIR] ${d.checkpoint}`] : []),
    ...data.reasons.map(reason => "[BLOCKED] " + reason),
  ].join("\n");

  return <section id="training-diagnostics" className={styles.blockers} aria-labelledby="diagnosis-title" tabIndex={-1}>
    <header>
      <h2 id="diagnosis-title">학습을 시작할 수 없는 이유 · {checks.length}건</h2>
      <button type="button" className={styles.button} disabled={pending} onClick={refresh}>{pending ? "확인 중…" : "환경 다시 확인"}</button>
    </header>
    <p>데이터셋 등록과 별도로 서버 실행 조건을 확인합니다. 주의사항을 숨겨도 실행 조건은 유지됩니다.</p>
    {hidden.has("compatibility") && checks.some(check => check.id === "compatibility") &&
      <p><strong>서버가 모든 학습 실행을 차단 중입니다. 숨긴 호환성 조건은 전체 진단 로그에서 확인하세요.</strong></p>}
    <div className={styles.checks}>
      {checks.map(({ title, current, help, id }, index) => isHidden(id) ? null :
        <article key={data.reasons[index]}><h3>{title}</h3><strong>{current}</strong>{help && <p>{help}</p>}</article>)}
    </div>
    <QueryDetails name="diagnostics" className={styles.report} summary={<>전체 진단 로그{hiddenCount > 0 && ` · 숨긴 조건 ${hiddenCount}건 포함`}</>}>
      {checks.filter(({ id }) => isHidden(id)).map(check =>
        <p key={check.title}><strong>{check.title} · {check.current}</strong> {check.help}</p>)}
      <CodeBlock title="training-check.log" value={report} scrollable />
    </QueryDetails>
    <a href="#training-notices" className={styles.noticeLink}>주의사항 표시 설정</a>
  </section>;
}
