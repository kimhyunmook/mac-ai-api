"use client";

import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, type ChangeEvent } from "react";

export type QueryChange = Record<string, string | number | null | undefined>;

// Client-only state. Server-backed page changes use Next links instead.
export function changeQuery(change: QueryChange, replace = false) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(change)) {
    if (value == null) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  if (url.href === window.location.href) return;
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

export function pageNumber(value: string | null) {
  return value && /^[1-9]\d{0,7}$/.test(value) ? Number(value) : 1;
}

// Group live typing into one history entry, preserving the screen before typing.
export function useQueryInput(key = "q", fallback = "") {
  const value = useSearchParams().get(key) ?? fallback;
  const ref = useRef<HTMLInputElement>(null);
  const editing = useRef("");
  useLayoutEffect(() => {
    if ((new URLSearchParams(window.location.search).get(key) ?? fallback) !== value) return;
    if (ref.current && ref.current.value !== value) ref.current.value = value;
  }, [key, value, fallback]);
  useLayoutEffect(() => {
    const reset = () => { editing.current = ""; };
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);
  return [value, {
    ref, defaultValue: value,
    onBlur: () => { editing.current = ""; },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      changeQuery({ [key]: event.target.value === fallback ? null : event.target.value }, editing.current === window.location.href);
      editing.current = window.location.href;
    },
  }] as const;
}

// Close an in-app dialog by returning to its opener. A pasted URL has no opener.
export function useQueryDialog() {
  const opened = useRef("");
  function open(change: QueryChange) {
    changeQuery(change);
    opened.current = window.location.href;
  }
  function close(clear: QueryChange) {
    if (opened.current === window.location.href) window.history.back();
    else changeQuery(clear, true);
  }
  return { open, close };
}
