"use client";

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import styles from "./css/database.module.css";

type Action = { label: string; run: () => void; danger?: boolean };
type Menu = { x: number; y: number; actions: Action[]; title: string; trigger: HTMLElement };

export function useContextMenu() {
  const [menu, setMenu] = useState<Menu>();
  const ref = useRef<HTMLDivElement>(null);

  function show(event: MouseEvent<HTMLElement>, title: string, actions: Action[]) {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget;
    const rect = trigger.getBoundingClientRect();
    const pointer = event.type === "contextmenu" && (event.clientX || event.clientY);
    setMenu({ title, actions, trigger, x: pointer ? event.clientX : rect.left, y: pointer ? event.clientY : rect.bottom });
  }

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!menu || !panel) return;
    panel.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - panel.offsetWidth - 8)) + "px";
    panel.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - panel.offsetHeight - 8)) + "px";
    panel.querySelector("button")?.focus({ preventScroll: true });
    const close = () => setMenu(undefined);
    const outside = (event: Event) => { if (!panel.contains(event.target as Node)) close(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  function dismiss() {
    setMenu(undefined);
    const target = menu?.trigger;
    (target?.matches("button") ? target : target?.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]"))?.focus({ preventScroll: true });
  }

  const popup = menu && createPortal(
    <div ref={ref} className={styles.context} role="menu" aria-label={menu.title} onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key === "Escape" || event.key === "Tab") { dismiss(); return; }
        const items = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        items[(next + items.length) % items.length].focus();
      }}>
      <small>{menu.title}</small>
      {menu.actions.map(action => <button key={action.label} type="button" role="menuitem" tabIndex={-1}
        data-danger={action.danger} onClick={() => { dismiss(); action.run(); }}>{action.label}</button>)}
    </div>, document.body,
  );
  return { show, popup };
}
