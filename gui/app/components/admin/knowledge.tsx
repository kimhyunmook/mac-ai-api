"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { json, post } from "../../hooks/api";
import { Dialog } from "../dialog";
import db from "./css/database.module.css";
import dashboard from "./css/dashboard.module.css";
import styles from "./css/knowledge.module.css";

type DocumentInfo = { id: string; revision: number; title: string; filename: string | null; enabled: boolean };
type DocumentRow = DocumentInfo & { indexed: boolean; chunks: number };
type Inventory = { documents: DocumentRow[]; model: string; enabled: boolean; error: string | null };
type Draft = DocumentInfo & { content: string };
const api = "/api/admin/knowledge";
const limit = 256 * 1024;
const empty: Draft = { id: "", revision: 0, title: "", filename: null, content: "", enabled: true };

export function Knowledge({ fromTraining = false }: { fromTraining?: boolean }) {
  return <main className={dashboard.detailPage}>
    <div className={dashboard.detailContent}>
      {fromTraining
        ? <Link href="/training">← 학습 방식 선택</Link>
        : <Link href="/admin">← 대시보드</Link>}
      <KnowledgeManager />
    </div>
  </main>;
}

function KnowledgeManager() {
  const client = useQueryClient();
  const [edit, setEdit] = useState<Draft | null>(null);
  const [remove, setRemove] = useState<DocumentRow | null>(null);
  const [notice, setNotice] = useState("");
  const list = useQuery({
    queryKey: ["knowledge"], queryFn: ({ signal }) => json<Inventory>(api, { signal }),
    refetchOnMount: "always",
    refetchInterval: ({ state: { data } }) => data?.enabled && data.documents.some(d => !d.indexed) ? data.error ? 10000 : 2000 : false,
  });
  const { data } = list;
  const read = useMutation({ mutationFn: (id: string) => json<Draft>(api + "?id=" + id), onSuccess: setEdit });
  function refresh(message: string) {
    setNotice(message);
    void client.invalidateQueries({ queryKey: ["knowledge"] });
  }
  const deletion = useMutation({
    mutationFn: ({ id, revision }: DocumentRow) => json(api, { ...post({ id, revision }), method: "DELETE" }),
    onSuccess: () => { setRemove(null); refresh("지식 문서와 해당 임베딩을 삭제했습니다."); },
  });
  return <>
    <header className={dashboard.overviewHeader}>
      <div><p className={dashboard.eyebrow}>RAG / KNOWLEDGE</p><h1>지식 임베딩</h1></div>
      <button className={db.primary} disabled={!data || read.isPending} onClick={() => setEdit(empty)}>＋ 지식 추가</button>
    </header>
    <section className={styles.info}>
      <div><strong>{data?.model ?? "임베딩 모델 확인 중"}</strong>
        <p>참조를 허용한 문서는 모든 대화에서 검색됩니다. 일반 채팅 기록은 같은 세션에서만 검색됩니다.</p>
        {data && <span>지식 문서 {data.documents.filter(d => d.indexed).length} / {data.documents.length}건 색인 완료</span>}
      </div>
      <Link className={dashboard.button} href="/admin/models?kind=embedding">임베딩 설정 →</Link>
    </section>
    {data && !data.enabled && <p role="status">RAG가 꺼져 있습니다. 저장한 문서는 다시 켜면 색인됩니다.</p>}
    {data?.error && <p role="alert">{data.error}</p>}
    {notice && <p role="status">{notice}</p>}
    {list.isPending && <p role="status">지식 목록을 불러오는 중…</p>}
    {(list.error || read.error) && <p role="alert" className="error">{(list.error || read.error)?.message}</p>}
    <section className={dashboard.panel}>
      <header className={dashboard.recentHeading}><h2>저장된 지식</h2>
        <button className={dashboard.button} disabled={list.isFetching} onClick={() => void list.refetch()}>새로고침</button>
      </header>
      {data?.documents.length === 0 && <p>지식 추가를 눌러 파일을 불러오거나 직접 작성하세요.</p>}
      {data?.documents.map(doc => <article key={doc.id} className={styles.row}>
        <div><strong>{doc.title}</strong><p>{doc.filename || "직접 작성"} · {doc.enabled ? "모든 대화에서 참조" : "참조 안 함"}</p></div>
        <span className={dashboard.badge}>지식 임베딩</span>
        <span>{doc.indexed ? "색인 완료" : !data.enabled || data.error ? "대기 중" : "색인 중"} · {doc.chunks}개 조각</span>
        <button className={dashboard.button} disabled={read.isPending} onClick={() => read.mutate(doc.id)}>보기·수정</button>
        <button className={dashboard.button} disabled={read.isPending} onClick={() => { deletion.reset(); setRemove(doc); }}>삭제</button>
      </article>)}
    </section>
    {edit && <Editor initial={edit} model={data?.model} onClose={() => setEdit(null)} onSaved={() => {
      setEdit(null); refresh("지식을 저장했습니다. 색인 상태는 목록에서 확인할 수 있습니다.");
    }} />}
    {remove && <Dialog open title="지식 삭제" busy={deletion.isPending} onClose={() => setRemove(null)}>
      <p>‘{remove.title}’ 문서와 모든 모델의 해당 벡터를 영구 삭제합니다.</p>
      {deletion.error && <p className="error" role="alert">{deletion.error.message}</p>}
      <div className={db.actions}>
        <button className={db.cancel} disabled={deletion.isPending} onClick={() => setRemove(null)}>취소</button>
        <button className={db.danger} disabled={deletion.isPending} onClick={() => deletion.mutate(remove)}>삭제</button>
      </div>
    </Dialog>}
  </>;
}

function Editor({ initial, model, onClose, onSaved }: {
  initial: Draft; model?: string; onClose: () => void; onSaved: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => json(api, { ...post(draft), method: initial.id ? "PUT" : "POST" }), onSuccess: onSaved,
  });
  const bytes = new TextEncoder().encode(draft.content).length;
  const busy = reading || save.isPending;
  const valid = !busy && !error && !!draft.title.trim() && !!draft.content.trim() && bytes <= limit && !draft.content.includes("\0");
  async function upload(file: File) {
    if (file.size > limit) return setError("256 KiB 이하 파일을 선택하세요.");
    setError(""); setReading(true);
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!content.trim() || content.includes("\0")) throw new Error();
      setDraft(previous => ({ ...previous, title: previous.title || file.name.slice(0, 160),
        filename: file.name, content }));
    } catch {
      setError("본문이 있는 UTF-8 텍스트 파일을 선택하세요. PDF와 바이너리는 지원하지 않습니다.");
    } finally { setReading(false); }
  }
  return <Dialog open wide title={initial.id ? "지식 수정" : "지식 추가"} busy={busy} onClose={onClose}>
    <form className={db.form} onSubmit={e => { e.preventDefault(); if (valid) save.mutate(); }}>
      <small>지식 임베딩 · {model} · UTF-8 텍스트 최대 256 KiB</small>
      <fieldset disabled={busy}>
        <label>제목<input required maxLength={160} placeholder="문서 이름" value={draft.title}
          onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>파일 업로드 · 아래 본문을 대체합니다
          <input type="file" onChange={e => {
            const file = e.target.files?.[0]; e.target.value = "";
            if (file) void upload(file);
          }} />
        </label>
        {draft.filename && <small>원본 파일 · {draft.filename}</small>}
        <div className={db.cell}>
          <label>지식 본문<textarea required rows={12} placeholder="내용을 자유롭게 입력하거나 TXT, Markdown, CSV, 코드 파일을 불러오세요."
            value={draft.content} onChange={e => { setError(""); setDraft({ ...draft, content: e.target.value }); }} /></label>
          <small>{bytes.toLocaleString("ko-KR")} / 262,144 바이트</small>
        </div>
        <label className={db.check}><input type="checkbox" checked={draft.enabled}
          onChange={e => setDraft({ ...draft, enabled: e.target.checked })} />모든 대화에서 참조</label>
      </fieldset>
      {(error || save.error || bytes > limit) && <p className="error" role="alert">{error || save.error?.message || "본문이 256 KiB를 초과합니다."}</p>}
      <div className={db.actions}>
        <button type="button" className={db.cancel} disabled={busy} onClick={onClose}>취소</button>
        <button className={db.primary} disabled={!valid}>{reading ? "파일 읽는 중…" : save.isPending ? "저장 중…" : "저장 및 임베딩"}</button>
      </div>
    </form>
  </Dialog>;
}
