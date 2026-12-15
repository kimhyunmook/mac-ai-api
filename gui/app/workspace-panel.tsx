"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke, isTauri } from "@tauri-apps/api/core";

type Entry = { path: string; directory: boolean };
export type FileAttachment = { path: string; content: string };
export function WorkspacePanel({ onAttach, busy, root, onRootChange, onChanging }: { onAttach: (file: FileAttachment) => void; busy: boolean; root: string; onRootChange: (path: string | null) => void; onChanging: (changing: boolean) => void }) {
  const [desktop, setDesktop] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [directory, setDirectory] = useState("");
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
  const select = useMutation({ onMutate: () => onChanging(true), onSettled: () => onChanging(false), mutationFn: () => invoke<string | null>("select_workspace"), onSuccess: (path) => {
    if (path) { onRootChange(path); setDirectory(""); setQuery(""); client.removeQueries({ queryKey: ["workspace"] }); }
  }});
  const clear = useMutation({ onMutate: () => onChanging(true), onSettled: () => onChanging(false), mutationFn: () => invoke("clear_workspace"), onSuccess: () => {
    onRootChange(null); setDirectory(""); setQuery(""); client.removeQueries({ queryKey: ["workspace"] });
  }});
  const files = useQuery({
    queryKey: ["workspace", root, directory, search], enabled: desktop && !!root,
    queryFn: () => search ? invoke<Entry[]>("search_workspace", { query: search }) : invoke<Entry[]>("list_workspace", { path: directory }),
  });
  const attach = useMutation({ mutationFn: async (path: string) => ({path, content: await invoke<string>("read_workspace_file", {path})}), onSuccess: onAttach });
  if (!desktop) return null;
  const error = initialError || select.error || clear.error || files.error || attach.error;
  return <section className="workspace-panel" aria-label="프로젝트 파일">
    <button className="workspace-select" type="button" disabled={busy || select.isPending || clear.isPending} onClick={() => select.mutate()}>{root ? "폴더 변경" : "프로젝트 폴더 선택"}</button>
    {root && <>
      <button type="button" disabled={busy || clear.isPending || select.isPending} onClick={() => clear.mutate()}>폴더 연결 해제</button>
      <p className="workspace-root" title={root}>{root.split("/").pop()}</p>
      <input aria-label="프로젝트 파일 이름 검색" placeholder="파일 이름 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
      {directory && !search && <button type="button" onClick={() => setDirectory(directory.split("/").slice(0,-1).join("/"))}>← 상위 폴더</button>}
      <div className="workspace-files">{files.data?.map((file) => <button type="button" key={file.path} title={file.path} disabled={busy || attach.isPending} onClick={() => {
        if (file.directory) setDirectory(file.path); else attach.mutate(file.path);
      }}>{file.directory ? "▸ " : "+ "}{search ? file.path : file.path.split("/").pop()}</button>)}</div>
      <small>AI가 선택 폴더에서 파일을 검색·생성·수정·이동·삭제할 수 있습니다. 변경 전 백업을 저장합니다.</small>
    </>}
    {error && <p className="error" role="status">{String(error)}</p>}
  </section>;
}
