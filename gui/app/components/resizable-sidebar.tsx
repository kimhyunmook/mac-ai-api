"use client";

import {
  useEffect, useId, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode,
} from "react";
import styles from "./css/resizable-sidebar.module.css";

const minimumWidth = 160;
const maximumWidth = 480;
const contentWidth = 320;

type Drag = { pointer: number; start: number; initial: number; previous: number; direction: number; latest?: number };
type Props = {
  label: string;
  storageId: string;
  defaultWidth: number;
  collapseAt: "compact" | "wide";
  className?: string;
  sidebarClassName?: string;
  sidebar: ReactNode;
  children: ReactNode;
};

function clamp(value: number, maximum = maximumWidth) {
  return Math.round(Math.min(maximum, Math.max(minimumWidth, value)));
}

export function ResizableSidebar({ label, storageId, defaultWidth, collapseAt, className, sidebarClassName, sidebar, children }: Props) {
  const storageKey = `mac-ai:sidebar-width:${storageId}`;
  const panelId = useId();
  const layout = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preferred, setPreferred] = useState(defaultWidth);
  const [limit, setLimit] = useState(maximumWidth);
  const [dragging, setDragging] = useState(false);
  const width = clamp(preferred, limit);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored !== null && Number.isFinite(Number(stored)) && Number(stored) >= minimumWidth) {
        setPreferred(clamp(Number(stored)));
      }
    } catch {
      // Resizing is still available when browser storage is disabled.
    }
  }, [storageKey]);

  useEffect(() => {
    const element = layout.current;
    if (!element) return;
    const measure = () => setLimit(Math.max(minimumWidth, Math.min(maximumWidth, element.clientWidth - contentWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function save(value: number) {
    setPreferred(value);
    try {
      window.localStorage.setItem(storageKey, String(value));
    } catch {
      // Keep the new width for this view.
    }
  }

  function direction(element: HTMLElement) {
    return getComputedStyle(element).direction === "rtl" ? -1 : 1;
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      start: event.clientX,
      initial: width,
      previous: preferred,
      direction: direction(event.currentTarget),
    };
    setDragging(true);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    current.latest = clamp(current.initial + (event.clientX - current.start) * current.direction, limit);
    setPreferred(current.latest);
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (cancelled) setPreferred(current.previous);
    else if (current.latest !== undefined) save(current.latest);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (drag.current) return;
    const step = event.shiftKey ? 48 : 16;
    const sign = direction(event.currentTarget);
    const sizes: Record<string, number> = {
      ArrowLeft: width - step * sign,
      ArrowRight: width + step * sign,
      Home: minimumWidth,
      End: limit,
    };
    const next = sizes[event.key];
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    save(clamp(next, limit));
  }

  return (
    <div ref={layout} className={[styles.layout, className].filter(Boolean).join(" ")}
      data-collapse={collapseAt} style={{ "--sidebar-width": `${width}px` } as CSSProperties}>
      <aside id={panelId} aria-label={label} className={[styles.panel, sidebarClassName].filter(Boolean).join(" ")}>
        {sidebar}
        <div className={styles.handle} role="separator" tabIndex={0} aria-label={`${label} 사이드바 너비`}
          aria-controls={panelId} aria-orientation="vertical" aria-valuemin={minimumWidth} aria-valuemax={limit}
          aria-valuenow={width} aria-valuetext={`${width}픽셀`} title="드래그하여 너비 조절 · 두 번 클릭하여 초기화"
          data-dragging={dragging || undefined}
          onPointerDown={start} onPointerMove={move} onPointerUp={(event) => finish(event, false)}
          onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}
          onKeyDown={resizeWithKeyboard} onDoubleClick={() => save(defaultWidth)} />
      </aside>
      {children}
    </div>
  );
}
