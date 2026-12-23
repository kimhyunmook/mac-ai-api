"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { changeQuery } from "../hooks/use-query-state";

export function QueryDetails({ name, id = "1", summary, children, className, onExpand }: {
  name: string;
  id?: string;
  summary: ReactNode;
  children: ReactNode | (() => ReactNode);
  className?: string;
  onExpand?: () => void;
}) {
  const values = useSearchParams().get(name)?.split(",") ?? [];
  const open = values.includes(id);
  return <details className={className} open={open}>
    <summary onClick={event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (!open) onExpand?.();
      const next = open ? values.filter(value => value !== id) : [...values, id];
      changeQuery({ [name]: next.join(",") || null });
    }}>{summary}</summary>
    {typeof children === "function" ? open && children() : children}
  </details>;
}
