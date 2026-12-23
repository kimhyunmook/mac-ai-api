"use client";

import { Icon } from "../studio";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke, isTauri } from "@tauri-apps/api/core";

type Entry = { path: string; directory: boolean };
export type FileAttachment = { path: string; content: string };

export function WorkspacePanel({ preview, onFile, onAttach, busy, root, onRootChange, onChanging, onSelect }: { preview: string | null; onFile: (path: string) => void; onAttach: (file: FileAttachment) => void; busy: boolean; root: string; onRootChange: (path: string | null) => void; onChanging: (changing: boolean) => void; onSelect: () => void }) {
  const [desktop, setDesktop] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const client = useQueryClient();
  useEffect(() => {
    const desktop = isTauri();
    setDesktop(desktop);
    if (!desktop) return;
    let active = true;
    onChanging(true);
    invoke<string | null>("get_workspace").then((path) => { if (active) onRootChange(path); })
      .catch(() => { if (active) setInitialError("선택 폴더를 확인하지 못했습니다. 앱을 다시 실행해 주세요."); })
      .finally(() => { if (active) onChanging(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 250); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    setQuery("");
    setSearch("");
  }, [root]);
  const clear = useMutation({ onMutate: () => onChanging(true), onSettled: () => onChanging(false), mutationFn: () => invoke("clear_workspace"), onSuccess: () => {
    onRootChange(null); setQuery(""); client.removeQueries({ queryKey: ["workspace"] });
  }});
  const attach = useMutation({ mutationFn: async (path: string) => ({path, content: await invoke<string>("read_workspace_file", {path})}), onSuccess: onAttach });
  if (!desktop) return null;
  const error = initialError || clear.error || attach.error;
  const disabled = busy || clear.isPending || attach.isPending;
  const tree = { root, disabled, preview, onFile, onAttach: attach.mutate };
  
  return (
    <section className="workspace-panel" aria-label="프로젝트 파일">
      {!root ? <button className="workspace-select" type="button" disabled={disabled} onClick={onSelect}>
        <Icon name="folder" />프로젝트 폴더 선택
      </button> : <>
        <div className="workspace-root">
          <Icon name="folder" size={17} />
          <strong title={root}>{root.split("/").pop() || root}</strong>
          <button type="button" disabled={disabled} aria-label="폴더 변경" onClick={onSelect}>변경</button>
          <button type="button" disabled={disabled} aria-label="폴더 연결 해제" onClick={() => clear.mutate()}>해제</button>
        </div>
        <label className="workspace-search">
          <Icon name="search" size={15} />
          <input type="search" aria-label="프로젝트 파일 이름 검색" placeholder="파일 이름 검색"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="workspace-files" key={root} hidden={!!search}>
          <WorkspaceEntries {...tree} path="" />
        </div>
        {search && <div className="workspace-files">
          <WorkspaceEntries {...tree} path="" search={search} />
        </div>}
      </>}
      {error && <p className="error" role="status">{String(error)}</p>}
    </section>
  );
}

type TreeProps = { preview: string | null; root: string; disabled: boolean; onFile: (path: string) => void; onAttach: (path: string) => void };

function WorkspaceEntries({ path, search, ...tree }: TreeProps & { path: string; search?: string }) {
  const files = useQuery({
    queryKey: ["workspace", tree.root, path, search],
    queryFn: () => search
      ? invoke<Entry[]>("search_workspace", { query: search })
      : invoke<Entry[]>("list_workspace", { path }),
  });
  if (files.isPending) return <p role="status">불러오는 중…</p>;
  if (files.isError) return <p className="error" role="status">{String(files.error)}</p>;
  if (!files.data.length) return <p role="status">{search ? "검색 결과가 없습니다." : "빈 폴더입니다."}</p>;

  return <ul>{files.data.map((entry) => {
    const name = entry.path.split("/").pop()!;
    const parent = search && entry.path.slice(0, -name.length);
    return <li key={entry.path}>
      {entry.directory ? <WorkspaceFolder {...tree} path={entry.path} name={name} /> :
        <div className="workspace-file-row">
          <button type="button" className="workspace-file" title={entry.path} aria-current={tree.preview === entry.path ? "true" : undefined}
            aria-label={`파일 열기 ${entry.path}`} disabled={tree.disabled} onClick={() => tree.onFile(entry.path)}>
            <FileIcon name={name} />
            <span className="workspace-name">{name}{parent && <small>{parent}</small>}</span>
          </button>
          <button type="button" className="workspace-add" title="채팅에 첨부" aria-label={`파일 첨부 ${entry.path}`}
            disabled={tree.disabled} onClick={() => tree.onAttach(entry.path)}>+</button>
        </div>}
    </li>;
  })}</ul>;
}

function WorkspaceFolder({ path, name, ...tree }: TreeProps & { path: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="workspace-folder" title={path} aria-label={`폴더 ${name}`}
      aria-expanded={open} disabled={tree.disabled} onClick={() => setOpen(!open)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" />
        <path fill="white" opacity=".3" d={open ? "M2 19 5 10h18l-3 9Z" : "M2 9h20v9H2Z"} />
      </svg>
      <span className="workspace-name">{name}</span>
    </button>
    {open && <WorkspaceEntries {...tree} path={path} />}
  </>;
}

function FileIcon({ name }: { name: string }) {
  const code = /\.(jsx?|tsx?|py|rs|go|css|html?|java|sh|json|ya?ml|toml|sql|c|cpp|h)$/i.test(name);
  const image = /\.(png|jpe?g|gif|svg|webp|avif|ico)$/i.test(name);
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"
    className={code ? "workspace-code" : image ? "workspace-image" : undefined}>
    <path d="M5 2h9l5 5v15H5Z M14 2v6h5" />
    {image ? <><circle cx="10" cy="12" r="1" /><path d="m5 19 4-4 2 2 4-4 4 4" /></>
      : <path d={code ? "m10 12-2.5 3 2.5 3m4-6 2.5 3-2.5 3" : "M8 12h8m-8 4h6"} />}
  </svg>;
}
