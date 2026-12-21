"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog } from "../dialog";
import { ExternalLink } from "../external-link";
import { trainingGet, trainingPost } from "../../training/data";
import styles from "./hugging-face.module.css";

type Summary = { id: string; downloads: number | null; likes: number | null; license: string | null; private: boolean; gated: boolean };
type SourceFile = { path: string; size: number | null };
type Details = Summary & { revision: string; files: SourceFile[]; files_truncated: boolean };
type Split = { config: string; split: string };
type Preview = { rows: { index: number; text: string; truncated: boolean }[]; next_offset: number | null };
type Job = {
  id: string; repo: string; revision: string; license: string | null; status: string; bytes_downloaded: number;
  bytes_total: number | null; failure: string | null; dataset_id: string | null; dataset_version: number | null;
  stats: { scanned?: number; accepted?: number; invalid?: number; duplicates?: number; filtered?: number; source?: { raw_saved?: boolean } } | null;
};
const labels: Record<string, string> = {
  queued: "대기", downloading: "다운로드 중", processing: "전처리 중", finalizing: "저장 중",
  succeeded: "완료", failed: "실패", cancelled: "취소됨", interrupted: "중단됨",
};
const categories = [
  ["instruction_tuning", "Instruction Tuning"], ["korean_instruction", "Korean Instruction"],
  ["code_generation", "Code Generation"], ["code_reasoning", "Code Reasoning"],
  ["function_calling", "Function Calling"], ["agent_trajectory", "Agent Trajectory"], ["custom", "Custom Dataset"],
];
const active = new Set(["queued", "downloading", "processing", "finalizing"]);
const retryable = new Set(["failed", "cancelled", "interrupted"]);
const jobKey = ["hugging-face", "jobs"] as const;
const formatter = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });

function get<T>(route: string, signal?: AbortSignal, params?: Record<string, string>) {
  return trainingGet<T>("huggingface/" + route + (params ? "?" + new URLSearchParams(params) : ""), signal);
}

function size(bytes: number | null) {
  if (bytes === null) return "크기 미확인";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${formatter.format(bytes / 1024)} KiB`;
  return `${formatter.format(bytes / 1024 ** 2)} MiB`;
}

function ErrorNotice({ error, repo }: { error: Error | string | null; repo?: string }) {
  const [guideOpen, setGuideOpen] = useState(false);
  const message = typeof error === "string" ? error : error?.message;
  const denied = !!message?.includes("Hugging Face에서 접근을 거부했습니다");
  const status = useQuery({
    queryKey: ["hugging-face", "status"],
    queryFn: ({ signal }) => get<{ token_configured: boolean; download_max_bytes: number }>("status", signal),
    enabled: denied,
    staleTime: 60_000,
  });
  if (!message) return null;
  if (!denied) return <p className={styles.error} role="alert">{message}</p>;
  return <>
    <div className={styles.accessError} role="alert">
      <p>{message}</p>
      <button type="button" onClick={() => setGuideOpen(true)}>접근 오류 해결 가이드</button>
    </div>
    <Dialog open={guideOpen} title="Hugging Face 접근 오류 해결" onClose={() => setGuideOpen(false)}>
      <p className={styles.guideIntro}>데이터셋 접근 권한, 이용 조건 동의, 서버 토큰을 차례로 확인해 주세요.</p>
      <ol className={styles.guideSteps}>
        <li><strong>데이터셋 이용 조건 확인</strong><span>아래 데이터셋 페이지를 같은 Hugging Face 계정으로 열고, 접근 요청 또는 이용 조건 동의를 완료해 주세요. 승인 대기 중이면 승인 후 다시 시도해야 합니다.</span></li>
        <li><strong>읽기 권한 토큰 확인</strong><span>해당 계정의 읽기 권한 토큰을 사용해야 합니다. 비공개 데이터셋이면 토큰 계정에 그 저장소 접근 권한도 있어야 합니다.</span></li>
        <li><strong>백엔드 환경변수 설정</strong><span><code>HUGGINGFACE_API_KEY</code>를 백엔드 서버의 로컬 <code>.env</code>에 설정하고 백엔드를 재시작해 주세요. GUI 환경 파일이 아니라 백엔드 환경에 설정합니다.</span></li>
        <li><strong>다시 시도</strong><span>서버 토큰 설정 상태는 유무만 표시합니다. 설정됨이어도 토큰 유효성이나 계정 권한까지 보장하지 않으므로 계정과 토큰 권한을 확인한 뒤 다시 가져오세요.</span></li>
      </ol>
      <p className={styles.tokenStatus}>현재 서버 토큰: {status.data ? status.data.token_configured ? "설정됨 · 유효성은 별도 확인 필요" : "미설정" : "상태 확인 안 됨"}</p>
      <div className={styles.guideLinks}>
        {repo && <ExternalLink className={styles.externalLink} href={`https://huggingface.co/datasets/${repo}`}>데이터셋 페이지 열기 ↗</ExternalLink>}
        <ExternalLink className={styles.externalLink} href="https://huggingface.co/settings/tokens">Hugging Face 토큰 설정 ↗</ExternalLink>
      </div>
    </Dialog>
  </>;
}

export function HuggingFaceDatasets() {
  const cache = useQueryClient();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("popular");
  const [repo, setRepo] = useState("");
  const connection = useQuery({ queryKey: ["hugging-face", "status"], queryFn: ({ signal }) =>
    get<{ token_configured: boolean; download_max_bytes: number }>("status", signal) });
  const datasets = useQuery({ queryKey: ["hugging-face", "search", search, sort], queryFn: ({ signal }) =>
    get<{ datasets: Summary[] }>("search", signal, { q: search, sort }), staleTime: 60_000 });
  const details = useQuery({ queryKey: ["hugging-face", "dataset", repo], enabled: !!repo, queryFn: ({ signal }) =>
    get<Details>("dataset", signal, { repo }) });
  const refreshJobs = () => cache.invalidateQueries({ queryKey: jobKey });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim();
    setSearch(next);
    if (/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(next)) setRepo(next);
  }

  return (
    <>
      <p className={styles.muted}>{connection.data
        ? `서버 토큰 ${connection.data.token_configured ? "설정됨" : "미설정"} · 작업당 다운로드 한도 ${size(connection.data.download_max_bytes)}`
        : "Hugging Face 연결 설정 확인 중…"}</p>
      <ErrorNotice error={connection.error} />
      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="hf-search">
          <h2 id="hf-search">데이터셋 검색</h2>
          <form className={styles.actions} onSubmit={submit}>
            <label>검색어 또는 데이터셋 ID<input value={draft} maxLength={100} onChange={(event) => setDraft(event.target.value)} /></label>
            <label>정렬<select value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="popular">인기순</option><option value="downloads">다운로드순</option><option value="latest">최신순</option>
            </select></label>
            <button type="submit">검색</button>
          </form>
          <ErrorNotice error={datasets.error} />
          {datasets.isPending && <p role="status">검색 중…</p>}
          {!!datasets.data && !datasets.data.datasets.length && <p>검색 결과가 없습니다.</p>}
          <ul className={styles.results}>
            {datasets.data?.datasets.map((row) => <li key={row.id}>
              <button type="button" aria-pressed={repo === row.id} onClick={() => setRepo(row.id)}>
                <strong>{row.id}</strong>
                <small>{row.license ?? "라이선스 미확인"}{row.gated && " · 접근 제한"}
                  {row.downloads !== null && ` · 다운로드 ${row.downloads.toLocaleString("ko-KR")}`}</small>
              </button>
            </li>)}
          </ul>
        </section>
        {!repo ? <section className={styles.panel}><h2>데이터셋 상세</h2><p>검색 결과에서 데이터셋을 선택하세요.</p></section>
          : details.data ? <DatasetDetails key={details.data.id + details.data.revision} data={details.data} refreshJobs={refreshJobs} />
          : <section className={styles.panel}><h2>{repo}</h2>
            {details.isPending && <p role="status">파일 목록을 불러오는 중…</p>}
          <ErrorNotice error={details.error} repo={repo} />
          </section>}
      </div>
      <Jobs />
    </>
  );
}

function DatasetDetails({ data, refreshJobs }: { data: Details; refreshJobs: () => Promise<void> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const start = useMutation({
    mutationFn: (body: unknown) => trainingPost("huggingface/jobs", body),
    onSuccess: () => { setOpen(false); setStarted(true); void refreshJobs(); },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (start.isPending || !selected.length) return;
    const fields = new FormData(event.currentTarget);
    if (fields.get("license_confirmed") !== "on") return;
    start.mutate({
      repo: data.id, revision: data.revision, files: selected,
      name: String(fields.get("name") ?? "").trim(),
      license_confirmed: true, category: fields.get("category"),
      max_rows: Number(fields.get("max_rows")), download_only: fields.get("download_only") === "on",
      keep_raw: fields.get("keep_raw") === "on",
      mapping: Object.fromEntries(["mode", "messages", "prompt", "context", "answer", "tools", "filter_column", "contains"].map(
        (name) => [name, String(fields.get(name) ?? "").trim()],
      )),
    });
  }

  return (
    <section className={styles.panel} aria-labelledby="hf-detail">
      <h2 id="hf-detail">{data.id}</h2>
      <dl className={styles.facts}><div><dt>라이선스</dt><dd>{data.license ?? "미확인"}</dd></div>
        <div><dt>원본 revision</dt><dd><code>{data.revision}</code></dd></div>
        <div><dt>접근</dt><dd>{data.gated ? "이용 조건 동의 및 권한 필요" : data.private ? "비공개" : "공개"}</dd></div>
      </dl>
      <ExternalLink className={styles.externalLink} href={`https://huggingface.co/datasets/${data.id}`}>Hugging Face에서 라이선스·이용 조건 보기 ↗</ExternalLink>
      <DatasetPreview repo={data.id} />
      <div className={styles.subhead}><h3>원본 파일</h3>
        {data.files.length > 0 && data.files.length <= 30 && <button type="button" onClick={() =>
          setSelected(selected.length === data.files.length ? [] : data.files.map((file) => file.path))}>
          {selected.length === data.files.length ? "선택 해제" : "전체 선택"}
        </button>}
      </div>
      {data.files_truncated && <p className={styles.muted}>파일 목록의 일부를 표시합니다.</p>}
      {!data.files.length && <p>지원하는 JSON, JSONL, CSV, Parquet 파일이 없습니다.</p>}
      <div className={styles.fileList}>
        {data.files.map((file) => <label key={file.path}>
          <input type="checkbox" checked={selected.includes(file.path)}
            disabled={selected.length >= 30 && !selected.includes(file.path)}
            onChange={(event) => setSelected((prior) => event.target.checked ? [...prior, file.path] : prior.filter((path) => path !== file.path))} />
          <code>{file.path}</code><small>{size(file.size)}</small>
        </label>)}
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={!selected.length} onClick={() => { start.reset(); setStarted(false); setOpen(true); }}>
          가져오기 설정 · {selected.length}/30
        </button>
        {started && <p role="status">작업을 등록했습니다. 아래 목록에서 진행 상태를 확인할 수 있습니다.</p>}
      </div>
      <Dialog open={open} title="Hugging Face 데이터셋 가져오기" busy={start.isPending} onClose={() => setOpen(false)}>
        {open && <form onSubmit={submit} className={styles.dialogForm}>
          <label>학습 데이터셋 이름<input name="name" defaultValue={data.id} required maxLength={200} /></label>
          <div className={styles.formGrid}>
            <label>데이터 유형<select name="category">{categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <label>최대 변환 행 수<input type="number" name="max_rows" min={3} max={10000} defaultValue={1000} required /></label>
          </div>
          <details><summary>컬럼 매핑 및 필터</summary>
            <div className={styles.formGrid}>
              <label>형식<select name="mode"><option value="auto">자동</option><option value="messages">대화 컬럼</option><option value="pair">질의·응답</option></select></label>
              {([["messages", "대화", "messages"], ["prompt", "질의", "instruction"], ["context", "추가 입력", "input"],
                ["answer", "응답", "output"], ["tools", "도구 스키마", "tools"], ["filter_column", "필터 컬럼", ""],
                ["contains", "포함할 문자열", ""]] as const).map(([name, label, value]) =>
                <label key={name}>{label}<input name={name} defaultValue={value} maxLength={name === "contains" ? 200 : 80}
                  required={name === "messages" || name === "prompt" || name === "answer"} /></label>)}
            </div>
          </details>
          <label className={styles.check}><input type="checkbox" name="keep_raw" /> 변환 후에도 원본 파일 보관</label>
          <label className={styles.check}><input type="checkbox" name="download_only" /> 원본만 다운로드</label>
          <label className={styles.check}><input type="checkbox" name="license_confirmed" required /> 라이선스와 이용 조건을 확인했습니다.</label>
          <ErrorNotice error={start.error} repo={data.id} />
          <button type="submit" className={styles.primary} disabled={start.isPending}>{start.isPending ? "등록 중…" : "작업 시작"}</button>
        </form>}
      </Dialog>
    </section>
  );
}

function DatasetPreview({ repo }: { repo: string }) {
  const [selection, setSelection] = useState(0);
  const [offset, setOffset] = useState(0);
  const splits = useQuery({
    queryKey: ["hugging-face", "splits", repo],
    queryFn: ({ signal }) => get<{ splits: Split[]; pending: boolean; failed: boolean }>("splits", signal, { repo }), retry: false,
  });
  const activeSplit = splits.data?.splits[selection];
  const preview = useQuery({
    queryKey: ["hugging-face", "preview", repo, activeSplit?.config, activeSplit?.split, offset],
    enabled: !!activeSplit, retry: false,
    queryFn: ({ signal }) => get<Preview>("preview", signal,
      { repo, config: activeSplit!.config, split: activeSplit!.split, offset: String(offset) }),
  });

  return (
    <div className={styles.preview}>
      <h3>행 미리보기</h3>
      <ErrorNotice error={splits.error ?? preview.error} repo={repo} />
      {splits.isPending && <p role="status">Config와 Split을 불러오는 중…</p>}
      {splits.data && !splits.data.splits.length && <p className={styles.muted}>{splits.data.pending
        ? "Dataset Viewer가 이 데이터셋을 준비 중입니다." : "이 데이터셋의 Viewer 미리보기를 사용할 수 없습니다."}</p>}
      {activeSplit && <>
        <label>Config · Split<select value={selection} onChange={(event) => { setSelection(Number(event.target.value)); setOffset(0); }}>
          {splits.data?.splits.map((item, index) => <option key={`${item.config}/${item.split}`} value={index}>{item.config} · {item.split}</option>)}
        </select></label>
        {preview.isPending && <p role="status">행을 불러오는 중…</p>}
        <div className={styles.previewRows}>
          {preview.data?.rows.map((row, index) => <details key={row.index ?? index}>
            <summary>행 {(row.index ?? offset + index) + 1}{row.truncated ? " · 일부 표시" : ""}</summary>
            <pre>{row.text}</pre>
          </details>)}
        </div>
        {!!preview.data && <div className={styles.actions}>
          <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 8))}>이전</button>
          <button type="button" disabled={preview.data.next_offset === null} onClick={() => {
            if (preview.data?.next_offset != null) setOffset(preview.data.next_offset);
          }}>다음</button>
        </div>}
      </>}
    </div>
  );
}

function Jobs() {
  const cache = useQueryClient();
  const jobs = useQuery({
    queryKey: jobKey, queryFn: ({ signal }) => get<{ jobs: Job[] }>("jobs", signal),
    refetchInterval: (query) => query.state.data?.jobs.some((job) => active.has(job.status)) ? 1600 : false,
  });
  const action = useMutation({ mutationFn: ({ id, operation }: { id: string; operation: "cancel" | "retry" }) =>
    trainingPost(`huggingface/jobs/${id}/${operation}`, {}),
    onSettled: () => cache.invalidateQueries({ queryKey: jobKey }),
  });
  return (
    <section className={styles.panel} aria-labelledby="hf-jobs">
      <div className={styles.subhead}><h2 id="hf-jobs">다운로드 및 전처리 작업</h2>
        <button type="button" disabled={jobs.isFetching} onClick={() => void jobs.refetch()}>새로고침</button></div>
      <ErrorNotice error={jobs.error ?? action.error} />
      {jobs.data && !jobs.data.jobs.length && <p>등록된 작업이 없습니다.</p>}
      <ul className={styles.jobs}>
        {jobs.data?.jobs.map((job) => <li key={job.id}>
          <div className={styles.subhead}><strong>{job.repo}</strong><span>{labels[job.status] ?? job.status}</span></div>
          <p className={styles.muted}>{job.revision.slice(0, 12)} · {job.license ?? "라이선스 미확인"} · {size(job.bytes_downloaded)}
            {job.bytes_total != null && ` / ${size(job.bytes_total)}`}{job.stats?.source?.raw_saved && " · 원본 보관"}</p>
          {job.status === "downloading" && (job.bytes_total ? <progress aria-label="다운로드 진행" max={job.bytes_total} value={job.bytes_downloaded} />
            : <progress aria-label="크기를 확인할 수 없는 다운로드 진행" />)}
          {job.stats?.accepted != null && <p>등록 {job.stats.accepted}행 · 중복 {job.stats.duplicates} · 검증 제외 {job.stats.invalid} · 필터 제외 {job.stats.filtered}</p>}
          {job.failure && <ErrorNotice error={job.failure} repo={job.repo} />}
          <div className={styles.actions}>
            {active.has(job.status) && job.status !== "finalizing" && <button type="button" disabled={action.isPending}
              onClick={() => action.mutate({ id: job.id, operation: "cancel" })}>취소</button>}
            {retryable.has(job.status) && <button type="button" disabled={action.isPending}
              onClick={() => action.mutate({ id: job.id, operation: "retry" })}>다시 시도</button>}
            {job.dataset_id && <Link href={"/training?" + new URLSearchParams({
              dataset: job.dataset_id, version: String(job.dataset_version ?? 1),
            })} prefetch={false}>이 데이터로 학습 설정 →</Link>}
          </div>
        </li>)}
      </ul>
    </section>
  );
}
