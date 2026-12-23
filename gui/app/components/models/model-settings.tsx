"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { changeQuery, useQueryInput } from "../../hooks/use-query-state";
import { isInstalling, useModelSettings } from "../../hooks/use-models";
import { EmbeddingSettings } from "./embedding-settings";
import { alternativeRuntimes, RuntimeModels } from "./runtime-models";
import { ExternalLink } from "../external-link";
import { StepFlow, type FlowStep } from "../step-flow";
import { Select } from "../select";
import styles from "./css/model-settings.module.css";

type Stage = "choose" | "download" | "activate";
const categories = { coding: "코딩", general: "범용", reasoning: "추론" };
const phases = {
  checking: "설치 상태 확인 중", downloading: "다운로드 중", downloaded: "다운로드 완료",
  warming: "모델 불러오는 중", ready: "전환 완료", failed: "작업 실패",
};

export function ModelSettings() {
  const { query, selection } = useModelSettings();
  const params = useSearchParams();
  const [search, filterInput] = useQueryInput();
  const installedOnly = params.get("installed") === "1";
  const chosen = params.get("model");
  const runtime = alternativeRuntimes.find(entry => entry.id === params.get("runtime"))?.id ?? "";
  const settings = query.data;
  const job = settings?.job?.kind === "embedding" ? null : settings?.job;
  const busy = selection.isPending || isInstalling(settings?.job);
  const tag = chosen || job?.tag || settings?.active;
  const model = settings?.catalog.find(entry => entry.tag === tag);
  const installed = !!tag && !!settings?.installed.includes(tag);
  const current = !!tag && settings?.active === tag;
  const problem = query.isError ? "모델 목록을 갱신하지 못했습니다."
    : !settings ? "모델 목록을 불러오는 중입니다."
    : !settings.separate_download ? "다운로드와 적용을 분리하려면 최신 백엔드로 재시작하세요."
    : settings.ollama_available === false ? "Ollama에 연결하지 못했습니다. 실행 상태를 확인하세요."
    : !settings.catalog.length ? "추천 모델 목록이 없습니다. PostgreSQL 연결을 확인하세요."
    : !model ? "목록에서 모델을 선택하세요."
    : model.recommended_ram_gb > settings.ram_gb ? "이 Mac의 메모리 기준을 초과합니다." : "";
  const filtered = settings?.catalog.filter(entry =>
    (!installedOnly || settings.installed.includes(entry.tag)) &&
    [entry.label, entry.tag, categories[entry.category]].some(text => text.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const steps: FlowStep<Stage>[] = [
    {
      id: "choose", label: "모델 선택", title: "채팅에 사용할 모델 선택",
      description: "Ollama 추천 목록에서 용도와 메모리 요구량을 비교하세요.",
      hint: model?.label ?? "추천 목록", complete: !!model && !problem, nextBlocked: problem,
      content: <>
        <div className={styles.tools}>
          <input type="search" aria-label="모델 검색" placeholder="모델 이름 또는 용도 검색"
            {...filterInput} />
          <label><input type="checkbox" checked={installedOnly} onChange={event => changeQuery({ installed: event.target.checked ? 1 : null })} />설치된 모델만</label>
        </div>
        {settings && !filtered?.length && !!settings.catalog.length && <p role="status">조건에 맞는 모델이 없습니다.</p>}
        <div className={styles.catalog}>
        {settings && filtered?.map(entry => {
          const large = entry.recommended_ram_gb > settings.ram_gb;
          const present = settings.installed.includes(entry.tag);
          return <button type="button" key={entry.tag} disabled={busy || large} aria-pressed={tag === entry.tag}
            onClick={() => { selection.reset(); changeQuery({ model: entry.tag }); }}>
            <span><strong>{entry.label}</strong>
              <b>{large ? "메모리 부족" : present ? entry.tag === settings.active ? "사용 중" : "설치됨" : "다운로드 필요"}</b>
            </span>
            <span>{entry.description}</span>
            <small>{categories[entry.category]} · 약 {entry.download_gb} GB · 권장 메모리 {entry.recommended_ram_gb} GB</small>
          </button>;
        })}
        </div>
        {model && <p className={styles.chosen} role="status">선택한 모델 · <strong>{model.tag}</strong></p>}
      </>,
    },
    {
      id: "download", label: "다운로드", title: "로컬 설치 확인",
      description: "다운로드 중에도 현재 채팅 모델은 유지됩니다. 이미 설치한 모델은 바로 적용 단계로 이동할 수 있습니다.",
      hint: installed ? "설치됨" : model ? `약 ${model.download_gb} GB` : "설치 확인",
      disabled: !!problem, complete: installed, nextBlocked: problem || (!installed ? "설치가 완료되면 적용할 수 있습니다." : undefined),
      content: model && <div className={styles.box}>
        <strong>{model.label} · {model.tag}</strong>
        <span>약 {model.download_gb} GB · 권장 메모리 {model.recommended_ram_gb} GB</span>
        <ExternalLink href={model.source_url}>모델 정보와 라이선스 ↗</ExternalLink>
        {installed ? <p>이 Mac에 설치되어 있습니다.</p>
          : <button type="button" disabled={busy || !!problem}
            onClick={() => selection.mutate({ tag: model.tag, action: "download" })}>다운로드 시작</button>}
      </div>,
    },
    {
      id: "activate", label: "모델 적용", title: "AI Studio 채팅 모델 변경",
      description: "로컬 모델을 불러오는 데 성공하면 이후 요청부터 변경한 모델을 사용합니다.",
      disabled: !!problem || !installed, complete: installed && current,
      hint: current && installed ? "사용 중" : "변경 확인",
      content: model && <div className={styles.box}>
        <span>현재 모델 · {settings?.active}</span>
        <strong>선택 모델 · {model.tag}</strong>
        {current && installed ? <Link href="/" prefetch={false}>AI Studio에서 대화하기 →</Link>
          : <button type="button" disabled={busy || !!problem || !installed}
            onClick={() => selection.mutate({ tag: model.tag, action: "activate" })}>채팅 모델로 적용</button>}
        {(problem || !installed) && <p role="status">{problem || "설치를 다시 확인하세요."}</p>}
      </div>,
    },
  ];

  const embedding = params.get("kind") === "embedding";
  return <div className={styles.settings}>
    <Link href="/admin" prefetch={false}>← 대시보드</Link>
    <nav className={styles.tabs} aria-label="모델 용도">
      <Link href="/admin/models" aria-current={!embedding ? "page" : undefined}>채팅</Link>
      <Link href="/admin/models?kind=embedding" aria-current={embedding ? "page" : undefined}>임베딩 · RAG</Link>
    </nav>
    {embedding ? <EmbeddingSettings query={query} selection={selection} /> : <>
    <header>
      <div><h1>채팅 모델 설정</h1>
        <p>현재 모델 · {settings?.active ?? "확인 중"} {settings && ` · 메모리 기준 ${settings.ram_gb} GB`}</p>
      </div>
      <button type="button" disabled={query.isFetching || selection.isPending} onClick={() => void query.refetch()}>새로고침</button>
    </header>
    {selection.error && <p className="error" role="alert">{selection.error.message}</p>}
    {job && (busy || job.tag === tag) && <div className={styles.status} role="status">
      {job.tag} · {phases[job.phase]}
      {job.phase === "downloading" && <progress max={100} value={job.progress ?? undefined} aria-label="현재 파일 다운로드" />}
      {job.error && <p className="error">{job.error}</p>}
    </div>}
    <StepFlow label="모델 설정 단계" current={steps.find(step => step.id === params.get("step") && !step.disabled)?.id ?? "choose"}
      steps={steps} busy={busy} onChange={step => changeQuery({ step, model: tag })} />
    <details className={styles.engines}>
      <summary>다른 로컬 엔진 모델 조회</summary>
      <Select label="로컬 엔진" value={runtime} onValueChange={id => changeQuery({ runtime: id })}
        options={[{ value: "", label: "엔진 선택" }, ...alternativeRuntimes.map(({ id, label }) => ({ value: id, label }))]} />
      {runtime && <RuntimeModels id={runtime} />}
    </details>
    </>}
  </div>;
}
