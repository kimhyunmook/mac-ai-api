"use client";

import { changeQuery, useQueryInput, type QueryChange } from "../../hooks/use-query-state";
import { Select } from "../select";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  activeJob, splitLabels, splits, statusLabels, trainingGet, trainingPost,
  type Adapter, type Capabilities, type Dataset, type Job, type Manifest, type Preflight,
} from "../../training/data";
import { StepFlow, type FlowStep } from "../step-flow";
import { Icon } from "../studio";
import { HuggingFaceDatasets } from "./hugging-face-datasets";
import { DatasetImport } from "./dataset-import";
import { TrainingNoticeSettings } from "./notice-settings";
import { TrainingEnvironment } from "./training-environment";
import { TrainingDiagnostics } from "./training-diagnostics";
import styles from "./css/training.module.css";

const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 6 });
const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const queryRoot = ["training"] as const;
const queryKey = (resource: string) => [...queryRoot, resource];

function formatDate(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? date.format(time) : value;
}

function QueryNotice({ pending, error, empty }: { pending?: boolean; error?: Error | null; empty?: string }) {
  if (error) return <p className={styles.error} role="alert">{error.message}</p>;
  if (pending) return <p className={styles.muted} role="status">불러오는 중…</p>;
  return empty ? <p className={styles.empty}>{empty}</p> : null;
}

type Source = "custom" | "hub";
type Stage = "source" | "hub" | "dataset" | "environment" | "settings" | "review" | "results";

export function TrainingDashboard() {
  const params = useSearchParams();
  const id = params.get("dataset") ?? "";
  const choice = {
    id: /^[0-9a-f-]{36}$/.test(id) ? id : "",
    version: params.has("version") ? Number(params.get("version")) : undefined,
  };
  const datasetMode = params.get("mode") === "dataset" || !!choice.id;
  const ragMode = !datasetMode && params.get("mode") === "rag";
  const cache = useQueryClient();
  const capabilities = useQuery({ enabled: datasetMode, queryKey: queryKey("capabilities"), queryFn: ({ signal }) => trainingGet<Capabilities>("capabilities", signal), staleTime: 60_000 });
  const datasets = useQuery({ enabled: datasetMode, queryKey: queryKey("datasets"), queryFn: ({ signal }) => trainingGet<{ datasets: Dataset[] }>("datasets", signal) });
  const jobs = useQuery({
    enabled: datasetMode, queryKey: queryKey("jobs"), queryFn: ({ signal }) => trainingGet<{ jobs: Job[] }>("jobs", signal),
    refetchInterval: (query) => query.state.data?.jobs.some((job) => activeJob(job.status)) ? 1500 : false,
  });
  const adapters = useQuery({ enabled: datasetMode, queryKey: queryKey("adapters"), queryFn: ({ signal }) => trainingGet<{ models: Adapter[] }>("adapters", signal) });
  const jobId = params.get("job") ?? "";
  const dataset = datasets.data?.datasets.find((entry) => entry.id === choice.id);
  const selected = jobs.data?.jobs.find((entry) => entry.id === jobId) ?? (jobId ? undefined : jobs.data?.jobs[0]);
  const running = jobs.data?.jobs.find((entry) => activeJob(entry.status));
  const previousRunning = useRef(false);
  const hasRunning = !!running;
  useEffect(() => {
    if (previousRunning.current && !hasRunning) void cache.invalidateQueries({ queryKey: queryKey("adapters") });
    previousRunning.current = hasRunning;
  }, [cache, hasRunning]);
  const refresh = () => void cache.invalidateQueries({ queryKey: queryRoot });
  const refreshJobs = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: queryKey("jobs") }),
      cache.invalidateQueries({ queryKey: queryKey("adapters") }),
    ]);
  };
  const ready = capabilities.data?.enabled === true && !capabilities.isError;
  const environment = capabilities.isError ? "학습 환경 조회에 실패했습니다. 새로고침해 주세요."
    : capabilities.isPending ? "학습 환경 확인 중입니다."
    : !ready ? "서버 실행 조건이 충족되지 않았습니다." : "";
  const jobStatus = jobs.isError ? "학습 작업 조회에 실패했습니다." : jobs.isPending ? "학습 작업 확인 중입니다." : "";

  const source = params.get("source") === "hub" ? "hub" : params.get("source") === "custom" || choice.id ? "custom" : null;
  const defaultStep = choice.id || source === "custom" ? "dataset" : source === "hub" ? "hub" : "source";
  const [iters, itersInput] = useQueryInput("iters", "100");
  const [seed, seedInput] = useQueryInput("seed", "0");
  const [rate, rateInput] = useQueryInput("rate", "0.00001");
  const [sequence, sequenceInput] = useQueryInput("sequence", "1024");
  const [confirmedFor, setConfirmedFor] = useState("");
  const version = choice.version ?? dataset?.version ?? 0;
  const confirmationKey = `${dataset?.id}/${version}/${sequence}/${iters}/${rate}/${seed}`;
  const confirmed = confirmedFor === confirmationKey;
  const latest = dataset?.version;
  const hasVersion = !!dataset && Number.isSafeInteger(version) && version >= 1 && version <= (latest ?? 0);
  const validSequence = Number.isSafeInteger(Number(sequence)) && Number(sequence) >= 128 && Number(sequence) <= 4096;
  const validParams = validSequence && Number.isInteger(+iters) && +iters >= 1 && +iters <= 10000 &&
    seed !== "" && Number.isInteger(+seed) && +seed >= 0 && +seed <= 2147483647 && +rate > 0 && +rate <= 0.001;
  const validate = useMutation({
    mutationFn: async (id: string) => trainingPost<{ id: string; version: number; valid: boolean; manifest: Manifest }>(`datasets/${id}/validate`, {}),
  });
  const preflight = useMutation({
    mutationFn: ({ id, version, length }: { id: string; version: number; length: number }) => trainingPost<Preflight>(
      `datasets/${id}/versions/${version}/mlx-preflight`, { max_seq_length: length },
    ),
  });
  const start = useMutation({
    mutationFn: (payload: { dataset_id: string; dataset_version: number; confirmed: boolean; iters: number; max_seq_length: number; learning_rate: number; seed: number }) =>
      trainingPost<{ id: string }>("jobs", payload),
    onSuccess: (job) => { setConfirmedFor(""); changeQuery({ job: job.id, step: "results" }); void refreshJobs(); },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dataset || !hasVersion || !validParams || !ready || jobStatus || checking || running || !confirmed || start.isPending) return;

    start.mutate({ dataset_id: dataset.id, dataset_version: version, confirmed: true,
      iters: Number(iters), seed: Number(seed), learning_rate: Number(rate),
      max_seq_length: Number(sequence) });
  }

  const check = validate.data?.id === dataset?.id && validate.data?.version === version ? validate.data : undefined;
  const report = preflight.data?.dataset_id === dataset?.id && preflight.data?.version === version &&
    preflight.data?.max_seq_length === Number(sequence) ? preflight.data : undefined;
  const checking = validate.isPending || preflight.isPending;
  const blockers = [
    environment, jobStatus,
    running && "이미 진행 중인 학습 작업이 있습니다.",
    !dataset ? "학습할 데이터셋을 선택하세요." : !hasVersion && "등록된 데이터셋 버전을 선택하세요.",
    !validParams && "학습 설정의 입력 범위를 확인하세요.",
    checking && "검사가 끝나면 시작할 수 있습니다.",
  ].filter(Boolean);
  if (!blockers.length && !confirmed) blockers.push("시작하려면 위의 학습 확인란을 선택하세요.");


  function move(next: Stage, changes: QueryChange = {}) {
    start.reset();
    setConfirmedFor("");
    changeQuery({ mode: "dataset", step: next, source, ...changes });
  }

  function selectSource(next: Source) {
    if (source !== next) {
      validate.reset();
      preflight.reset();
    }
    move(next === "hub" ? "hub" : "dataset", source === next ? {} : {
      source: next, dataset: null, version: null, repo: null, q: null, page: null, sort: null,
      filePage: null, previewPage: null, split: null, jobPage: null, rows: null, logs: null,
    });
  }

  function selectDataset(id: string, version: number) {
    validate.reset();
    preflight.reset();
    void cache.invalidateQueries({ queryKey: queryKey("datasets") });
    move("dataset", { dataset: id, version });
  }

  const steps: FlowStep<Stage>[] = [
    {
      id: "source", label: "가져오기", shortLabel: "방식", title: "데이터 준비 방식 선택",
      description: "직접 준비한 데이터를 사용하거나 Hugging Face에서 학습 데이터를 찾아보세요.",
      hint: source === "hub" ? "Hugging Face" : source === "custom" ? "커스텀" : "방식 선택",
      complete: !!source, hideNext: true,
      content: <div className={styles.cards}>
        <button type="button" onClick={() => selectSource("custom")}>
          <Icon name="folder" />
          <strong>커스텀</strong>
          <span>등록한 데이터셋을 선택하거나 내 컴퓨터에서 JSON 또는 JSONL 파일을 등록합니다.</span>
          <b>데이터셋 선택 <span aria-hidden="true">→</span></b>
        </button>
        <button type="button" onClick={() => selectSource("hub")}>
          <Icon name="search" />
          <strong>Hugging Face</strong>
          <span>공개 데이터셋을 검색하고 샘플과 라이선스를 확인한 뒤 가져옵니다.</span>
          <b>목록 살펴보기 <span aria-hidden="true">→</span></b>
        </button>
      </div>,
    },
    ...(source === "hub" ? [{
      id: "hub" as const, label: "데이터 탐색", shortLabel: "탐색", title: "Hugging Face에서 가져오기",
      description: "데이터셋을 가져온 뒤 아래 작업 목록에서 ‘이 데이터셋 사용’을 누르세요. 이전에 가져온 데이터도 선택할 수 있습니다.",
      hint: "검색과 전처리", complete: !!choice.id, hideNext: !choice.id,
      content: <HuggingFaceDatasets onSelect={selectDataset} />,
    }] : []),
    {
      id: "dataset", label: "데이터셋", shortLabel: "선택", title: "학습 데이터 선택",
      disabled: !source || (source === "hub" && !choice.id),
      description: source === "hub" ? "가져온 데이터셋과 버전을 확인하세요. 다른 데이터는 이전 단계에서 선택할 수 있습니다."
        : "등록한 데이터셋과 버전을 선택하거나 JSON 또는 JSONL 파일을 등록하세요.",
      hint: hasVersion ? `${dataset.name} · v${version}` : "선택 또는 등록",
      complete: hasVersion, nextBlocked: hasVersion ? undefined : "데이터셋과 버전을 선택하세요.",
      content: <div className={styles.stack}>
        <QueryNotice pending={datasets.isPending} error={datasets.error} />
        <fieldset className={styles.formFields} disabled={checking || start.isPending}>
          <label>데이터셋<Select label="데이터셋" disabled={source === "hub"} value={choice.id}
            onValueChange={id => { changeQuery({ mode: "dataset", source: "custom", dataset: id || null, version: null }); validate.reset(); preflight.reset(); }}
            options={[
              { value: "", label: "데이터셋 선택" },
              ...(datasets.data?.datasets ?? []).map(item => ({ value: item.id, label: item.name })),
            ]} /></label>
          <label>버전<input type="number" min={1} max={latest ?? 1} step={1} required value={version || ""} disabled={!latest}
            onChange={(event) => { changeQuery({ version: Number(event.target.value) }); validate.reset(); preflight.reset(); }} />
            {!!latest && <small>최신 버전 {latest}</small>}
          </label>
        </fieldset>
        {source === "custom" && <DatasetImport datasets={datasets.data?.datasets ?? []}
          selectedId={choice.id} onSaved={selectDataset} />}
      </div>,
    },
    {
      id: "environment", label: "환경 확인", shortLabel: "환경", title: "학습 환경 확인",
      description: "서버 실행이 제한되어도 다음 단계에서 데이터 검증을 진행할 수 있습니다.",
      nextBlocked: !hasVersion ? "데이터셋과 버전을 먼저 선택하세요." : undefined,
      hint: ready ? "실행 가능" : capabilities.isPending ? "확인 중" : "실행 제한", complete: ready,
      content: <>
        <dl className={styles.metrics}>
          <div><dt>학습 실행</dt><dd className={ready ? styles.good : undefined}>{capabilities.data ? (ready ? "사용 가능" : "비활성") : "—"}</dd></div>
          <div><dt>베이스 모델</dt><dd>{capabilities.data?.base_checkpoint ?? "—"}</dd></div>
          <div><dt>통합 메모리</dt><dd>{capabilities.data?.memory_bytes == null ? "—" : `${number.format(capabilities.data.memory_bytes / 1024 ** 3)} GiB`}</dd></div>
          <div><dt>MLX-LM</dt><dd>{capabilities.data?.mlx_lm_version ?? "—"}</dd></div>
        </dl>
        <QueryNotice pending={capabilities.isPending} error={capabilities.error} />
        {capabilities.data && <TrainingEnvironment setup={capabilities.data.setup} />}
        {capabilities.data && !capabilities.data.enabled && <TrainingDiagnostics data={capabilities.data}
          pending={capabilities.isFetching} refresh={() => void capabilities.refetch()} />}

        <TrainingNoticeSettings />
      </>,
    },
    {
      id: "settings", disabled: !hasVersion, label: "설정·검증", shortLabel: "설정", title: "학습 설정과 데이터 검증",
      description: hasVersion ? `${dataset.name} · v${version}에 적용할 값을 정하고 파일과 토큰 길이를 확인하세요.` : "첫 단계에서 데이터셋을 선택하면 검증할 수 있습니다.",
      hint: report ? "토큰 검사 완료" : "반복 횟수와 토큰 길이",
      complete: !!report && validParams && (version !== latest || !!check?.valid),
      nextBlocked: !hasVersion ? "데이터셋을 먼저 선택하세요." : !validParams ? "입력 범위를 확인하세요." : undefined,
      content: <div className={styles.stack}>
        <fieldset className={styles.formFields} disabled={checking || start.isPending}>
          <div className={styles.inputs}>
            <label>학습 반복 횟수<input type="number" name="iters" min={1} max={10000} step={1} {...itersInput} required /></label>
            <label>최대 시퀀스 길이<input type="number" name="max_seq_length" min={128} max={4096} step={1} {...sequenceInput} required
              onChange={(event) => { sequenceInput.onChange(event); preflight.reset(); }} /></label>
            <label>학습률<input type="number" name="learning_rate" min={0} max={0.001} step="any" {...rateInput} required /></label>
            <label>시드<input type="number" name="seed" min={0} max={2147483647} step={1} {...seedInput} required /></label>
          </div>
        </fieldset>
        <div className={styles.actions}>
          <button type="button" className={styles.button} disabled={!dataset || !hasVersion || version !== latest || checking || start.isPending}
            onClick={() => dataset && validate.mutate(dataset.id)}>{validate.isPending ? "검증 중…" : "최신 버전 검증"}</button>
          <button type="button" className={styles.button} disabled={!dataset || !hasVersion || !validSequence || checking || start.isPending}
            onClick={() => dataset && preflight.mutate({ id: dataset.id, version, length: Number(sequence) })}>
            {preflight.isPending ? "검사 중…" : "MLX 토크나이저 검사"}
          </button>
        </div>
        {validate.error && <p role="alert" className={styles.error}>{validate.error.message}</p>}
        {preflight.error && <p role="alert" className={styles.error}>{preflight.error.message}</p>}
        {check?.valid && <p role="status" className={styles.feedback}>
          버전 {check.version} 파일 검증 완료 · {splits.map((split) => `${splitLabels[split]} ${check.manifest[split].rows}행`).join(" / ")}
        </p>}
        {report && <div className={styles.tableWrap} role="region" tabIndex={0} aria-label="토크나이저 검사 결과">
          <table><caption>토크나이저 검사 결과</caption><thead><tr>
            <th scope="col">분리</th><th scope="col">행</th><th scope="col">최대 토큰</th><th scope="col">최소 답변 토큰</th>
          </tr></thead><tbody>{splits.map((split) => <tr key={split}>
            <th scope="row">{splitLabels[split]}</th><td>{report.splits[split].rows}</td>
            <td>{report.splits[split].max_tokens}</td><td>{report.splits[split].min_assistant_tokens}</td>
          </tr>)}</tbody></table>
        </div>}
        {version !== latest && hasVersion && <p className={styles.muted}>파일 검증은 최신 버전에서만 가능합니다.</p>}
        {!validParams && <p role="alert" className={styles.error}>반복 1~10,000회 · 시퀀스 128~4,096 · 학습률 0 초과 0.001 이하 · 시드 0~2,147,483,647</p>}
      </div>,
    },
    {
      id: "review", disabled: !hasVersion || !validParams, label: "실행 확인", shortLabel: "실행", title: "학습 시작 전 확인",
      description: "선택한 데이터와 설정을 확인하세요. 학습을 시작해도 현재 대화 모델은 유지됩니다.",
      hint: "최종 설정 검토",
      content: <form className={styles.stack} onSubmit={submit}>
        <dl className={styles.summary}>
          {[
            ["데이터셋", hasVersion ? `${dataset.name} · v${version}` : "선택 필요"],
            ["베이스 모델", capabilities.data?.base_checkpoint ?? "확인 중"],
            ["학습 반복 횟수", iters], ["최대 시퀀스 길이", sequence], ["학습률", rate], ["시드", seed],
            ["파일 검증", check?.valid ? "완료" : "미확인"], ["토크나이저 검사", report ? "완료" : "미확인"],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className={styles.start}>
          <label className={styles.confirmation}><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmedFor(event.target.checked ? confirmationKey : "")}
            disabled={!ready || !!jobStatus || !validParams || !hasVersion || !!running || start.isPending || checking} />선택한 설정으로 로컬 학습을 시작합니다.</label>
          {blockers.length > 0 && <p id="training-start-reason" className={styles.muted} role="status">
            {blockers.join(" ")} {environment && <button type="button" className={styles.button} onClick={() => move("environment")}>환경 확인</button>}
          </p>}
          <button className={styles.primary} type="submit" aria-describedby={blockers.length ? "training-start-reason" : undefined}
            disabled={!!blockers.length || start.isPending}>
            {start.isPending ? "시작 요청 중…" : "학습 시작"}
          </button>
          {start.error && <p role="alert" className={styles.error}>{start.error.message}</p>}
        </div>
      </form>,
    },
    {
      id: "results", label: "작업 결과", shortLabel: "결과", title: "학습 작업과 결과",
      description: "작업별 진행 상황과 로그를 보고 저장된 어댑터를 확인하세요.",
      hint: running ? statusLabels[running.status] : `작업 ${jobs.data?.jobs.length ?? 0}건`,
      content: <>
        <section className={styles.panel} aria-labelledby="training-jobs">
          <header><h2 id="training-jobs">학습 작업</h2>
            {running && <span className={styles.badge} data-tone="active">{statusLabels[running.status]}</span>}
          </header>
          <div className={styles.panelBody}>
            <QueryNotice pending={jobs.isPending} error={jobs.error} empty={!jobs.data?.jobs.length ? "등록된 학습 작업이 없습니다." : undefined} />
            <ul className={styles.jobList} aria-label="학습 작업 목록">
              {jobs.data?.jobs.map((job) => <li key={job.id}>
                <button type="button" aria-pressed={job.id === selected?.id} onClick={() => changeQuery({ job: job.id })}>
                  <span><strong>{datasets.data?.datasets.find((entry) => entry.id === job.dataset_id)?.name ?? job.model_id}</strong>
                    <small>v{job.dataset_version} · {formatDate(job.created_at)}</small></span>
                  <span className={styles.badge} data-tone={activeJob(job.status) ? "active" : job.status}>{statusLabels[job.status]}</span>
                </button>
              </li>)}
            </ul>
            {selected && <JobDetails key={selected.id} job={selected} onChanged={refreshJobs} />}
          </div>
        </section>

        <section className={styles.panel} aria-labelledby="training-adapters">
          <header><h2 id="training-adapters">학습된 어댑터</h2></header>
          <div className={styles.panelBody}>
            <QueryNotice pending={adapters.isPending} error={adapters.error} empty={!adapters.data?.models.length ? "저장된 어댑터가 없습니다." : undefined} />
            {!!adapters.data?.models.length && <div className={styles.tableWrap} role="region" aria-label="학습된 어댑터 목록" tabIndex={0}>
              <table><thead><tr><th scope="col">베이스 모델</th><th scope="col">생성 시각</th><th scope="col">SHA-256</th></tr></thead>
                <tbody>{adapters.data.models.map((adapter) => <tr key={adapter.id}>
                  <td>{adapter.base_model}</td><td>{formatDate(adapter.created_at)}</td><td><code>{adapter.metadata.sha256 ?? "—"}</code></td>
                </tr>)}</tbody>
              </table>
            </div>}
          </div>
        </section>
      </>,
    },
  ];

  const stage = steps.find(step => step.id === params.get("step") && !step.disabled)?.id ?? defaultStep;
  useEffect(() => { setConfirmedFor(""); }, [stage, confirmationKey]);

  function navigate(mode?: "dataset" | "rag") {
    setConfirmedFor("");
    window.history.pushState(null, "", mode ? `/training?mode=${mode}` : "/training");
    window.scrollTo(0, 0);
  }

  if (!datasetMode && !ragMode) return <main className={styles.main}>
    <section className={styles.chooser} aria-labelledby="training-title">
      <h1 id="training-title">모델 학습</h1>
      <p>사용할 방식을 선택하세요.</p>
      <div className={styles.cards}>
        <button type="button" onClick={() => navigate("dataset")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <ellipse cx="12" cy="5" rx="8" ry="3" />
            <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0" />
          </svg>
          <strong>데이터셋 학습</strong>
          <span>대화 예시를 등록하고 MLX LoRA로 모델의 답변 방식과 표현을 조정합니다.</span>
          <b>학습 단계 열기 <span aria-hidden="true">→</span></b>
        </button>
        <button type="button" onClick={() => navigate("rag")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9l4 4v2M7 8h6M7 12h3" />
            <circle cx="16" cy="15" r="4" /><path d="m19 18 3 3" />
          </svg>
          <strong>RAG <small>준비 중</small></strong>
          <span>등록한 문서에서 질문과 관련된 내용을 찾아 답변에 활용합니다.</span>
          <b>기능 안내 보기 <span aria-hidden="true">→</span></b>
        </button>
      </div>
    </section>
  </main>;

  return <main className={styles.main}>
    <button type="button" className={styles.back} onClick={() => navigate()}>← 학습 방식 선택</button>
    {ragMode ? <section className={styles.rag}>
      <h1>문서 검색 기반 답변 · RAG</h1>
      <p>문서 등록과 검색 기능을 준비하고 있습니다.</p>
    </section> : <>
      <header className={styles.header}>
        <h1>데이터셋 학습</h1>
        <div className={styles.actions}>
          {running && <button type="button" className={styles.button} onClick={() => {
            move("results", { job: running.id });
          }}>진행 중인 작업 보기</button>}
          <button type="button" className={styles.button} onClick={refresh}
            disabled={[capabilities, datasets, jobs, adapters].some(query => query.isFetching)}>새로고침</button>
        </div>
      </header>
      <StepFlow label="데이터셋 학습 단계" steps={steps} current={stage} onChange={move} busy={start.isPending || checking} />
    </>}
  </main>;
}

function JobDetails({ job, onChanged }: { job: Job; onChanged: () => Promise<void> }) {
  const log = useQuery({
    queryKey: [...queryKey("jobs"), job.id, "logs", job.status],
    queryFn: ({ signal }) => trainingGet<{ text: string }>(`jobs/${job.id}/logs`, signal),
    refetchInterval: activeJob(job.status) ? 1500 : false,
  });
  const cancel = useMutation({
    mutationFn: () => trainingPost(`jobs/${job.id}/cancel`, {}),
    onSuccess: onChanged,
  });
  const iterations = job.config.iters;
  const measured = job.metrics.iteration;
  return (
    <section className={styles.jobDetail} aria-label="선택한 작업 상세">
      <div className={styles.jobHeader}>
        <div><h3>{job.model_id}</h3><small>{job.id}</small></div>
        {(job.status === "queued" || job.status === "running") &&
          <button type="button" className={styles.button} onClick={() => cancel.mutate()} disabled={cancel.isPending}>학습 취소</button>}
      </div>
      <dl className={styles.jobMetrics}>
        <div><dt>반복</dt><dd>{measured == null ? "—" : number.format(measured)}{iterations != null && ` / ${iterations}`}</dd></div>
        <div><dt>Loss</dt><dd>{job.metrics.loss == null ? "—" : number.format(job.metrics.loss)}</dd></div>
      </dl>
      {measured != null && !!iterations && <progress max={iterations} value={measured} aria-label="학습 반복 진행률" />}
      {job.failure && <p className={styles.error} role="status">{job.failure}</p>}
      {cancel.error && <p className={styles.error} role="alert">{cancel.error.message}</p>}
      <h3>작업 로그</h3>
      <QueryNotice pending={log.isPending} error={log.error} empty={!log.data?.text ? "아직 기록된 로그가 없습니다." : undefined} />
      {!!log.data?.text && <pre className={styles.logs} tabIndex={0} aria-label="작업 로그">{log.data.text}</pre>}
    </section>
  );
}
