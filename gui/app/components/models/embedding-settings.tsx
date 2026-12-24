"use client";

import Link from "next/link";
import { useState } from "react";
import { isInstalling, type useModelSettings } from "../../hooks/use-models";
import { Select } from "../select";
import styles from "./css/model-settings.module.css";

export function EmbeddingSettings({ query, selection }: ReturnType<typeof useModelSettings>) {
  const [choice, setChoice] = useState("");
  const settings = query.data;
  const rag = settings?.embedding;
  if (!settings || !rag?.active) return <p role="status">{query.isPending ? "임베딩 설정을 불러오는 중…" :
    "임베딩 설정을 불러오지 못했습니다. 최신 서버와 PostgreSQL 연결을 확인하세요."}</p>;
  const job = settings.job?.kind === "embedding" ? settings.job : null;
  const busy = selection.isPending || isInstalling(settings.job);
  const selected = choice || job?.tag || rag.active;
  const entry = rag.catalog.find(item => item.tag === selected);
  const installed = settings.installed.includes(selected);
  const current = selected === rag.active && rag.enabled;
  const unavailable = settings.ollama_available === false;
  const large = !!entry && entry.recommended_ram_gb > settings.ram_gb;
  const total = rag.total ?? 0;
  const indexed = rag.indexed ?? 0;
  const phase = { checking: "설치 확인 중", downloading: "다운로드 중", downloaded: "다운로드 완료",
    warming: "임베딩 검증 중", ready: job?.action === "disable" ? "RAG 꺼짐" : "적용 완료", failed: "작업 실패" };
  function apply(tag: string, action: "download" | "activate" | "disable") {
    selection.mutate({ tag, action, kind: "embedding" });
  }
  return <>
    <header>
      <div><h1>임베딩 설정</h1>
        <p>채팅 모델은 그대로 유지됩니다. 채팅 기록은 같은 대화에서만 검색하고, 공유한 지식은 모든 대화에서 검색합니다.</p>
      </div>
      <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>새로고침</button>
    </header>
    <Link href="/admin/knowledge">지식 임베딩 · 파일 업로드 및 직접 작성 →</Link>
    <section className={styles.rag} aria-label="대화 색인">
      <div><strong>{rag.active}</strong>{rag.dimensions && <span> · {rag.dimensions.toLocaleString("ko-KR")}차원</span>}</div>
      <div role="status">{!rag.enabled ? "RAG 꺼짐" : unavailable ? "Ollama 연결 필요" :
        !settings.installed.includes(rag.active) ? "모델 다운로드 필요" : rag.error ||
        (!total ? "색인할 대화 없음" : indexed < total ? "색인 중" : "색인 완료")} · 채팅 메시지 {indexed} / {total}</div>
      <progress aria-label="메시지 색인 진행률" max={total || 1} value={indexed} />
      <p>완료된 질문과 답변을 이 Mac에서 자동으로 색인합니다. 모델을 변경하면 해당 모델의 색인을 사용하고 누락된 메시지를 채웁니다. RAG를 끄면 색인과 검색이 중지되고 기존 벡터는 유지됩니다.</p>
      <button type="button" disabled={busy || (!rag.enabled && (unavailable || !settings.installed.includes(rag.active)))}
        onClick={() => apply(rag.active!, rag.enabled ? "disable" : "activate")}>{rag.enabled ? "RAG 끄기" : "RAG 켜기"}</button>
    </section>
    <section className={styles.rag} aria-label="임베딩 모델 선택">
      <h2>Ollama 임베딩 모델</h2>
      <Select id="embedding-model" label="임베딩 모델" value={selected} disabled={busy}
        onValueChange={value => { selection.reset(); setChoice(value); }}
        options={rag.catalog.map(item => ({ value: item.tag,
          label: item.tag + (settings.installed.includes(item.tag) ? " · 설치됨" : " · 다운로드 필요") }))} />
      {entry && <p>{entry.description} · 약 {entry.download_gb} GB · 권장 메모리 {entry.recommended_ram_gb} GB</p>}
      {large && <p role="status">이 Mac의 메모리 기준을 초과합니다.</p>}
      <div className={styles.box}>
        <button type="button" disabled={busy || !entry || large || unavailable || (installed && current && !rag.error)}
          onClick={() => apply(selected, installed ? "activate" : "download")}>
          {!installed ? "다운로드 시작" : current ? rag.error ? "다시 연결" : "사용 중" : "적용하고 RAG 켜기"}
        </button>
      </div>
      {selection.error && <p className="error" role="alert">{selection.error.message}</p>}
      {job && <div className={styles.status} role="status">{job.tag} · {phase[job.phase]}
        {job.phase === "downloading" && <progress max={100} value={job.progress ?? undefined} aria-label="다운로드 진행률" />}
        {job.error && <p className="error">{job.error}</p>}
      </div>}
    </section>
  </>;
}
