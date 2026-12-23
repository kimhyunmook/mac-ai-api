"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { common, createLowlight } from "lowlight";
import { CodeBlock } from "../code-block";
import styles from "./css/file-preview.module.css";

const highlighter = createLowlight(common);
type Tokens = ReturnType<typeof highlighter.highlight>["children"];

function renderTokens(tokens: Tokens): ReactNode {
  return tokens.map((token, index) => {
    if (token.type === "text") return token.value;
    if (token.type !== "element") return null;
    const classes = token.properties.className;
    return <span key={index} className={Array.isArray(classes) ? classes.join(" ") : undefined}>
      {renderTokens(token.children)}
    </span>;
  });
}

function Source({ content, extension }: { content: string; extension: string }) {
  const tokens = useMemo(() => {
    if (!highlighter.registered(extension)) return content;
    try {
      return renderTokens(highlighter.highlight(extension, content).children);
    } catch {
      return content;
    }
  }, [content, extension]);
  return <div className={`markdown-body ${styles.source}`}>
    <CodeBlock title={extension || "텍스트"} scrollable><code>{tokens}</code></CodeBlock>
  </div>;
}

function staticDocument(content: string) {
  // Parse in a detached document. The preview has no access to the host app or project URLs.
  const page = document.implementation.createHTMLDocument();
  page.documentElement.innerHTML = content;
  page.querySelectorAll("script, base, link, meta, iframe, frame, object, embed").forEach(node => node.remove());
  page.querySelectorAll("a, area").forEach(link => {
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
  });
  const policy = page.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  page.head.prepend(policy);
  return "<!doctype html>" + page.documentElement.outerHTML;
}

function PreviewBody({ root, path }: { root: string; path: string }) {
  const extension = path.split("/").pop()?.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "";
  const html = extension === "html" || extension === "htm";
  const [rendered, setRendered] = useState(html);
  const file = useQuery({
    queryKey: ["file-preview", root, path],
    queryFn: () => invoke<string>("read_workspace_file", { path }),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const documentText = useMemo(() => html && file.data ? staticDocument(file.data) : "", [file.data, html]);

  if (file.isPending) return <p role="status">파일을 여는 중…</p>;
  if (file.isError) return <p role="alert" className="error">
    파일을 열 수 없습니다. 선택한 프로젝트 안에 있는 64 KiB 이하의 UTF-8 텍스트 파일인지 확인해 주세요.
  </p>;
  if (!file.data) return <p role="status">빈 파일입니다.</p>;
  return <div className={styles.viewer}>
    <div className={styles.toolbar}>
      <span title={path}>{path}</span>
      {html && <div role="group" aria-label="HTML 보기 방식">
        <button type="button" aria-pressed={rendered} onClick={() => setRendered(true)}>미리보기</button>
        <button type="button" aria-pressed={!rendered} onClick={() => setRendered(false)}>소스 코드</button>
      </div>}
    </div>
    {rendered ? <>
      <iframe className={styles.frame} title={`${path} HTML 미리보기`} sandbox="" referrerPolicy="no-referrer" srcDoc={documentText} />
      <small>정적 미리보기에서는 스크립트와 외부 파일을 불러오지 않습니다.</small>
    </> : <Source content={file.data} extension={extension} />}
  </div>;
}

export function FilePreview({ root, path, onClose }: { root: string; path: string; onClose: () => void }) {
  return <div className={styles.panel}
    onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
    <header className={styles.heading}>
      <h2 title={path} aria-live="polite">{path.split("/").pop()}</h2>
      <button type="button" aria-label="파일 패널 닫기" title="파일 패널 닫기" onClick={onClose}>×</button>
    </header>
    <PreviewBody root={root} path={path} />
  </div>;
}
