"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; } catch { /* WKWebView fallback below */ }
  }
  const focused = document.activeElement;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw new Error("Copy unavailable");
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    if (selection) { selection.removeAllRanges(); ranges.forEach((range) => selection.addRange(range)); }
  }
}
export function CopyButton({ text, label = "복사", description }: { text: string | (() => string); label?: string; description?: string }) {
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <button type="button" className="copy-button" aria-label={status || description || label} onClick={async (event) => {
    event.stopPropagation();
    if (event.currentTarget.closest("summary")) event.preventDefault();
    clearTimeout(timer.current);
    try { await copyText(typeof text === "function" ? text() : text); setStatus("복사됨"); }
    catch { setStatus("복사 실패"); }
    timer.current = setTimeout(() => setStatus(""), 1800);
  }}><span role="status">{status || label}</span></button>;
}
export function CodeBlock({ value, title = "코드", children, scrollable }: { scrollable?: boolean; value?: string; title?: string; children?: ReactNode }) {
  const code = useRef<HTMLPreElement>(null);
  return <section className="code-panel" aria-label={title}>
    <div className="code-toolbar"><span>{title}</span><CopyButton text={() => value ?? code.current?.textContent ?? ""} description={`${title} 복사`} /></div>
    <pre ref={code} tabIndex={scrollable ? 0 : undefined}>{value !== undefined ? <code>{value}</code> : children}</pre>
  </section>;
}
