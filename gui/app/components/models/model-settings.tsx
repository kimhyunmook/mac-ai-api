"use client";

import { memo, useRef, useState } from "react";
import { isInstalling, useModelSettings } from "../../hooks/use-models";
import { alternativeRuntimes, RuntimeModels, type RuntimeId } from "./runtime-models";
import { ExternalLink } from "../external-link";

const categories = { coding: "코딩", general: "범용", reasoning: "추론" };
const phases = {
  checking: "설치 상태 확인 중",
  downloading: "다운로드 중",
  warming: "모델 불러오는 중",
  ready: "전환 완료",
  failed: "전환 실패",
};

export const ModelSettings = memo(function ModelSettings({ initialModel, busy }: { initialModel: string | null; busy: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [runtime, setRuntime] = useState<"ollama" | RuntimeId>("ollama");
  const { query, selection } = useModelSettings(open && runtime === "ollama");
  const settings = query.data;
  const sending = selection.isPending;
  const requestError = selection.error?.message;
  const loadError = query.isError ? "모델 목록을 불러올 수 없습니다." : "";
  const job = settings?.job;
  const running = isInstalling(job);
  const active = settings?.active ?? initialModel;

  return (
    <>
      <button type="button" className="model model-trigger" aria-label={`모델 설정, 현재 모델 ${active ?? "확인 필요"}`}
        onClick={() => { dialog.current?.showModal(); setOpen(true); selection.reset(); }}>
        {active ? `Ollama · ${active}` : "모델 설정"} <span aria-hidden="true">⌄</span>
        {running && <small>변경 중</small>}
      </button>
      <dialog ref={dialog} className="model-dialog" onClose={() => setOpen(false)} aria-labelledby="model-dialog-title">
        <div className="model-dialog-header">
          <div>
            <h2 id="model-dialog-title">모델 설정</h2>
            {settings && <p>이 맥의 메모리 기준 {settings.ram_gb} GB</p>}
          </div>
          <button type="button" className="model-close" aria-label="모델 설정 닫기" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className="runtime-tabs" role="group" aria-label="로컬 실행 엔진">
          <button type="button" aria-pressed={runtime === "ollama"} onClick={() => setRuntime("ollama")}>Ollama</button>
          {alternativeRuntimes.map((entry) => (
            <button key={entry.id} type="button" aria-pressed={runtime === entry.id} onClick={() => setRuntime(entry.id)}>
              {entry.label}
            </button>
          ))}
        </div>
        {open && runtime !== "ollama" && <RuntimeModels id={runtime} />}
        {runtime === "ollama" && <>
        {(loadError || requestError) && <p className="error" role="alert">{requestError || loadError}</p>}
        {job && (
          <div className="model-job">
            <p role="status">{job.tag} · {phases[job.phase]}</p>
            {job.phase === "downloading" && (
              <progress max={100} value={job.progress ?? undefined} aria-label="현재 파일 다운로드" />
            )}
            {job.error && <p className="error">{job.error}</p>}
          </div>
        )}
        {!settings && !loadError && <p className="hint">모델 목록을 불러오는 중입니다.</p>}
        {settings && settings.catalog.length === 0 && <p className="hint">추천 모델을 사용하려면 PostgreSQL을 연결하세요.</p>}
        {settings && settings.catalog.length > 0 && (
          <div className="model-list">
            {settings.catalog.map((model) => {
              const installed = settings.installed.includes(model.tag);
              const current = active === model.tag;
              const tooLarge = model.recommended_ram_gb > settings.ram_gb;
              return (
                <article className="model-row" key={model.tag}>
                  <div>
                    <ExternalLink href={model.source_url}>{model.label}</ExternalLink>
                    <p>{model.description}</p>
                    <small>{categories[model.category]} · 약 {model.download_gb} GB · 권장 {model.recommended_ram_gb} GB RAM</small>
                  </div>
                  <button type="button" onClick={() => selection.mutate(model.tag)}
                    disabled={(current && installed) || tooLarge || running || sending || busy}
                    aria-label={`${model.label} ${tooLarge ? "메모리 부족" : current && installed ? "사용 중" : installed ? "선택" : "설치 후 선택"}`}>
                    {tooLarge ? "메모리 부족" : current && installed ? "사용 중" : installed ? "선택" : "설치 후 선택"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
        </>}
      </dialog>
    </>
  );
});
