"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  activeJob, splitLabels, splits, statusLabels, trainingGet, trainingPost,
  type Adapter, type Capabilities, type Dataset, type Job, type Manifest, type Preflight,
} from "../../training/data";
import { DatasetImport } from "./dataset-import";
import { TrainingNoticeSettings } from "./notice-settings";
import { useTrainingNotices, visibleTrainingReasons } from "../../training/notice-preferences";
import styles from "./training.module.css";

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

export function TrainingDashboard({ initialDataset }: { initialDataset?: { id: string; version?: number } }) {
  const cache = useQueryClient();
  const capabilities = useQuery({ queryKey: queryKey("capabilities"), queryFn: ({ signal }) => trainingGet<Capabilities>("capabilities", signal), staleTime: 60_000 });
  const datasets = useQuery({ queryKey: queryKey("datasets"), queryFn: ({ signal }) => trainingGet<{ datasets: Dataset[] }>("datasets", signal) });
  const jobs = useQuery({
    queryKey: queryKey("jobs"), queryFn: ({ signal }) => trainingGet<{ jobs: Job[] }>("jobs", signal),
    refetchInterval: (query) => query.state.data?.jobs.some((job) => activeJob(job.status)) ? 1500 : false,
  });
  const adapters = useQuery({ queryKey: queryKey("adapters"), queryFn: ({ signal }) => trainingGet<{ models: Adapter[] }>("adapters", signal) });
  const [choice, setChoice] = useState<{ id: string; version?: number }>(initialDataset ?? { id: "" });
  const [jobId, setJobId] = useState("");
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
  const ready = capabilities.data?.enabled === true;
  const hiddenNotices = useTrainingNotices();
  const reasons = visibleTrainingReasons(capabilities.data?.reasons ?? [], hiddenNotices);

  return (
    <main className={styles.main}>
      <header className={styles.header}>
        <div><p className={styles.eyebrow}>MLX · LoRA</p><h1>모델 학습</h1></div>
        <button type="button" className={styles.button} onClick={refresh}
          disabled={[capabilities, datasets, jobs, adapters].some((query) => query.isFetching)}>새로고침</button>
      </header>

      <dl className={styles.metrics}>
        <div><dt>학습 실행</dt><dd className={ready ? styles.good : undefined}>{capabilities.data ? (ready ? "사용 가능" : "비활성") : "—"}</dd></div>
        <div><dt>베이스 모델</dt><dd>{capabilities.data?.base_checkpoint ?? "—"}</dd></div>
        <div><dt>통합 메모리</dt><dd>{capabilities.data?.memory_bytes == null ? "—" : `${number.format(capabilities.data.memory_bytes / 1024 ** 3)} GiB`}</dd></div>
        <div><dt>MLX-LM</dt><dd>{capabilities.data?.mlx_lm_version ?? "—"}</dd></div>
      </dl>
      <QueryNotice pending={capabilities.isPending} error={capabilities.error} />
      {!ready && capabilities.data && <div className={styles.blockers}>
        {reasons.length > 0 ? <details open>
          <summary>학습을 시작할 수 없는 이유</summary>
          <ul>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </details> : <p>표시할 학습 주의사항이 없습니다.</p>}
        <a href="#training-notices" className={styles.noticeLink}>주의사항 표시 설정</a>
      </div>}

      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="training-setup">
          <header><h2 id="training-setup">학습 설정</h2></header>
          <div className={styles.panelBody}>
            <QueryNotice pending={datasets.isPending} error={datasets.error} />
            <TrainingForm
              datasets={datasets.data?.datasets ?? []}
              dataset={dataset}
              choice={choice}
              onChoice={setChoice}
              ready={ready && !jobs.isPending && !jobs.isError}
              running={!!running}
              onStarted={(id) => { setJobId(id); void refreshJobs(); }}
            />
            <DatasetImport datasets={datasets.data?.datasets ?? []} selectedId={choice.id} onSaved={(id, version) => {
              setChoice({ id, version });
              void cache.invalidateQueries({ queryKey: queryKey("datasets") });
            }} />
          </div>
        </section>

        <section className={styles.panel} aria-labelledby="training-jobs">
          <header><h2 id="training-jobs">학습 작업</h2>
            {running && <span className={styles.badge} data-tone="active">{statusLabels[running.status]}</span>}
          </header>
          <div className={styles.panelBody}>
            <QueryNotice pending={jobs.isPending} error={jobs.error} empty={!jobs.data?.jobs.length ? "등록된 학습 작업이 없습니다." : undefined} />
            <ul className={styles.jobList} aria-label="학습 작업 목록">
              {jobs.data?.jobs.map((job) => <li key={job.id}>
                <button type="button" aria-pressed={job.id === selected?.id} onClick={() => setJobId(job.id)}>
                  <span><strong>{datasets.data?.datasets.find((entry) => entry.id === job.dataset_id)?.name ?? job.model_id}</strong>
                    <small>v{job.dataset_version} · {formatDate(job.created_at)}</small></span>
                  <span className={styles.badge} data-tone={activeJob(job.status) ? "active" : job.status}>{statusLabels[job.status]}</span>
                </button>
              </li>)}
            </ul>
            {selected && <JobDetails key={selected.id} job={selected} onChanged={refreshJobs} />}
          </div>
        </section>
      </div>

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
      <TrainingNoticeSettings />
    </main>
  );
}

function TrainingForm({ datasets, dataset, choice, onChoice, ready, running, onStarted }: {
  datasets: Dataset[];
  dataset?: Dataset;
  choice: { id: string; version?: number };
  onChoice: (choice: { id: string; version?: number }) => void;
  ready: boolean;
  running: boolean;
  onStarted: (id: string) => void;
}) {
  const [sequence, setSequence] = useState("1024");
  const [confirmedFor, setConfirmedFor] = useState("");
  const version = choice.version ?? dataset?.version ?? 0;
  const confirmationKey = `${dataset?.id}/${version}/${sequence}`;
  const confirmed = confirmedFor === confirmationKey;
  const latest = dataset?.version;
  const hasVersion = !!dataset && Number.isSafeInteger(version) && version >= 1 && version <= (latest ?? 0);
  const validSequence = Number.isSafeInteger(Number(sequence)) && Number(sequence) >= 128 && Number(sequence) <= 4096;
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
    onSuccess: (job) => { setConfirmedFor(""); onStarted(job.id); },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dataset || !hasVersion || !validSequence || !ready || running || !confirmed || start.isPending) return;
    const values = new FormData(event.currentTarget);
    start.mutate({ dataset_id: dataset.id, dataset_version: version, confirmed: true,
      iters: Number(values.get("iters")), seed: Number(values.get("seed")), learning_rate: Number(values.get("learning_rate")),
      max_seq_length: Number(sequence) });
  }

  const check = validate.data?.id === dataset?.id && validate.data?.version === version ? validate.data : undefined;
  const report = preflight.data?.dataset_id === dataset?.id && preflight.data?.version === version &&
    preflight.data?.max_seq_length === Number(sequence) ? preflight.data : undefined;
  const checking = validate.isPending || preflight.isPending;

  return (
    <form onSubmit={submit} className={styles.stack}>
      <fieldset className={styles.formFields} onChange={() => { setConfirmedFor(""); start.reset(); }} disabled={start.isPending || checking}>
        <label>데이터셋<select value={choice.id} onChange={(event) => {
          onChoice({ id: event.target.value }); validate.reset(); preflight.reset();
        }}>
          <option value="">데이터셋 선택</option>
          {datasets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <div className={styles.inputs}>
          <label>버전<input type="number" min={1} max={latest ?? 1} step={1} required value={version || ""} disabled={!latest}
            onChange={(event) => { onChoice({ id: choice.id, version: Number(event.target.value) }); validate.reset(); preflight.reset(); }} />
            {!!latest && <small>최신 버전 {latest}</small>}
          </label>
          <label>학습 반복 횟수<input type="number" name="iters" min={1} max={10000} step={1} defaultValue={100} required /></label>
          <label>최대 시퀀스 길이<input type="number" name="max_seq_length" min={128} max={4096} step={1} value={sequence} required
            onChange={(event) => { setSequence(event.target.value); preflight.reset(); }} /></label>
          <label>학습률<input type="number" name="learning_rate" min={0} max={0.001} step="any" defaultValue={0.00001} required
            onChange={(event) => event.target.setCustomValidity(event.target.value && Number(event.target.value) <= 0 ? "학습률은 0보다 커야 합니다." : "")} /></label>
          <label>시드<input type="number" name="seed" min={0} max={2147483647} step={1} defaultValue={0} required /></label>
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
      <div className={styles.start}>
        <label className={styles.confirmation}><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmedFor(event.target.checked ? confirmationKey : "")}
          disabled={!ready || !hasVersion || running || start.isPending || checking} />선택한 설정으로 로컬 학습을 시작합니다.</label>
        <button className={styles.primary} type="submit" disabled={!ready || !hasVersion || !validSequence || running || !confirmed || start.isPending || checking}>
          {start.isPending ? "시작 요청 중…" : "학습 시작"}
        </button>
        {start.error && <p role="alert" className={styles.error}>{start.error.message}</p>}
      </div>
    </form>
  );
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
