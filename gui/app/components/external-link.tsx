"use client";

import { useState, type MouseEvent, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { openExternalUrl } from "../lib/external-url";

export function ExternalLink({ href, children, className }: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!isTauri()) return;
    event.preventDefault();
    setFailed(false);
    void openExternalUrl(href).catch(() => setFailed(true));
  }

  return <>
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} onClick={handleClick}>{children}</a>
    {failed && <small className="external-link-error" role="alert">기본 브라우저에서 열지 못했습니다. 주소를 복사해 열어 주세요: {href}</small>}
  </>;
}
