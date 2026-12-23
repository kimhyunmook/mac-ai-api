import { QueryDetails } from "../query-details";
import { Select } from "../select";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { trainingPost, type TrainingSetup } from "../../training/data";
import { CodeBlock } from "../code-block";
import styles from "./css/training.module.css";

const sources: Record<string, string> = {
  auto: "자동 감지", env: "서버 환경 변수", local: "앱 데이터 폴더",
  venv: "홈 가상환경", hub: "Hugging Face 캐시",
};

function LocalPaths() {
  const [python, setPython] = useState("");
  const [model, setModel] = useState("");
  const invalid = [python, model].some(path => path && (!path.startsWith("/") || /[\r\n]/.test(path)));
  const quote = (path: string) => "'" + path.replaceAll("'", "'\\''") + "'";
  const commands = [
    python && "export AI_TRAINING_PYTHON=" + quote(python),
    model && "export AI_TRAINING_MODEL_DIR=" + quote(model),
  ].filter(Boolean).join("\n");
  return <QueryDetails name="paths" summary="다른 경로 직접 지정">
    <p>신뢰하는 경로만 입력하세요. 아래 명령을 백엔드 실행 터미널에서 실행하고 같은 셸에서 서버를 다시 시작하세요. 자동 감지 또는 서버 환경 변수를 선택하면 적용됩니다.</p>
    <div className={styles.formFields}>
      <label>MLX-LM Python<input value={python} onChange={e => setPython(e.target.value)} placeholder="/Users/me/mlx/bin/python" /></label>
      <label>체크포인트 폴더<input value={model} onChange={e => setModel(e.target.value)} placeholder="/Users/me/models/Qwen3.5-4B" /></label>
    </div>
    {invalid ? <p role="alert">슬래시(/)로 시작하는 절대 경로를 입력하세요.</p>
      : commands && <CodeBlock title="서버 환경 변수 · 현재 셸" value={commands} scrollable />}
  </QueryDetails>;
}

export function TrainingEnvironment({ setup }: { setup?: TrainingSetup }) {
  const cache = useQueryClient();
  const [draft, setDraft] = useState<TrainingSetup["preferences"]>();
  const save = useMutation({
    mutationFn: (values: TrainingSetup["preferences"]) => trainingPost("settings", values),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["training", "capabilities"] });
      setDraft(undefined);
    },
  });
  const values = draft ?? setup?.preferences;
  function edit(change: Partial<TrainingSetup["preferences"]>) {
    if (!values) return;
    save.reset();
    setDraft({ ...values, ...change });
  }
  return <section className={styles.environment} aria-label="학습 환경 설정">
    <h2>학습 환경 설정</h2>
    {setup && values ? <>
      <p>자동 감지는 서버 환경 변수, 앱 데이터 폴더, 홈 가상환경 또는 모델 캐시 순으로 확인합니다. 설치나 다운로드는 진행하지 않습니다.</p>
      <fieldset disabled={save.isPending} className={styles.formFields}>
        <div className={styles.environmentFields}>
          {(["python", "checkpoint"] as const).map(key => {
            const paths = setup[key === "python" ? "python_paths" : "checkpoint_paths"];
            const source = setup[key === "python" ? "python_source" : "checkpoint_source"];
            const selected = values[key];
            return <label key={key}>{key === "python" ? "MLX Python 환경" : "MLX 체크포인트"}
              <Select label={key === "python" ? "MLX Python 환경" : "MLX 체크포인트"}
                value={selected} onValueChange={value => edit({ [key]: value })}
                options={["auto", ...Object.keys(paths)].map(value => ({ value, label: sources[value] }))} />
              <small>적용 중 · {source ? paths[source] ?? "경로 없음" : "감지되지 않음"}</small>
              {selected !== "auto" && selected !== source && <small>선택 · {paths[selected] ?? "경로 없음"}</small>}
            </label>;
          })}
          <label>서버 학습 허용
            <Select label="서버 학습 허용" value={String(values.enabled)}
              onValueChange={value => edit({ enabled: value === "null" ? null : value === "true" })}
              options={[
                { value: "null", label: `서버 기본값 · ${setup.server_enabled ? "허용" : "꺼짐"}` },
                { value: "true", label: "허용" }, { value: "false", label: "꺼짐" },
              ]} />
            <small>허용해도 호환성 및 메모리 제한은 유지됩니다.</small>
          </label>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => save.mutate(values)}>{save.isPending ? "확인 중…" : "저장하고 다시 확인"}</button>
          <button type="button" className={styles.button} onClick={() => edit({ python: "auto", checkpoint: "auto", enabled: null })}>기본값으로 되돌리기</button>
        </div>
      </fieldset>
      {save.isError && <p role="alert">{save.error.message}</p>}
      {save.isSuccess && <p role="status">서버에 저장했습니다. 실행 가능 여부는 진단 결과에서 확인하세요.</p>}
    </> : <p>최신 백엔드로 재시작하면 자동 감지와 설정 저장을 사용할 수 있습니다. 기존 서버에서는 AI_TRAINING_ENABLED와 경로를 환경 변수로 지정하세요.</p>}
    {setup && (!setup.python_source || !setup.checkpoint_source) && <QueryDetails name="setupHelp" summary="자동 감지되지 않을 때">
      {!setup.python_source && <>
        <p>별도 환경이 없다면 터미널에서 다음 명령으로 홈 가상환경을 만들 수 있습니다. 기존 폴더가 있으면 설치를 건너뜁니다.</p>
        <CodeBlock title="MLX-LM 설치 · 선택 사항" scrollable value={`test ! -e "$HOME/.venvs/mlx-lm" &&
  python3 -m venv "$HOME/.venvs/mlx-lm" &&
  "$HOME/.venvs/mlx-lm/bin/python" -m pip install mlx-lm`} />
      </>}
      {!setup.checkpoint_source && <p>이미 받은 Qwen3.5-4B 원본 폴더를 직접 지정하거나 {setup.checkpoint_paths.local}에 두세요. 가중치와 토크나이저가 필요합니다. 데이터 검증만 할 때는 대용량 가중치를 받을 필요가 없습니다.</p>}
      <p>준비 후 자동 감지를 선택하고 저장하세요. 설치만으로 학습 실행 제한이 풀리지는 않습니다.</p>
    </QueryDetails>}
    <LocalPaths />
  </section>;
}
