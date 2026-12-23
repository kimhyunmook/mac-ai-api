"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import styles from "./css/select.module.css";

export type SelectOption = { value: string; label: string };

type SelectProps = {
  label: string;
  options: readonly SelectOption[];
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
};

export function Select({ label, options, id, name, value, defaultValue, onValueChange, disabled, required }: SelectProps) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ text: "", time: 0 });
  const [local, setLocal] = useState(defaultValue ?? options[0]?.value ?? "");
  const [cursor, setCursor] = useState<number | null>(null);
  const selected = options.findIndex(option => option.value === (value ?? local));
  const active = cursor === null ? -1 : Math.min(cursor, options.length - 1);
  const open = active >= 0 && !disabled;
  const current = options[selected];

  useLayoutEffect(() => {
    const button = trigger.current;
    const list = menu.current;
    if (!button || !list || !open) return;
    const position = () => {
      const rect = button.getBoundingClientRect();
      if (!rect.width || button.matches(":disabled")) {
        setCursor(null);
        return;
      }
      const width = Math.min(Math.max(rect.width, 200), window.innerWidth - 20);
      const below = window.innerHeight - rect.bottom;
      const above = below < Math.min(288, list.scrollHeight + 16) && rect.top > below;
      Object.assign(list.style, {
        width: width + "px",
        left: Math.max(10, Math.min(rect.left, window.innerWidth - width - 10)) + "px",
        maxHeight: Math.max(0, Math.min(280, (above ? rect.top : below) - 16)) + "px",
        top: above ? "auto" : rect.bottom + 6 + "px",
        bottom: above ? window.innerHeight - rect.top + 6 + "px" : "auto",
      });
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!button.contains(target) && !list.contains(target)) setCursor(null);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(button);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (open) menu.current?.children[active]?.scrollIntoView({ block: "nearest" });
    else setCursor(null);
  }, [active, open]);

  function choose(index: number) {
    const option = options[index];
    setCursor(null);
    trigger.current?.focus({ preventScroll: true });
    if (!option || trigger.current?.matches(":disabled") || index === selected) return;
    if (value === undefined) setLocal(option.value);
    onValueChange?.(option.value);
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    const last = options.length - 1;
    const start = Math.max(0, selected);
    switch (event.key) {
      case "ArrowDown": setCursor(open ? Math.min(last, active + 1) : start); break;
      case "ArrowUp": setCursor(open ? Math.max(0, active - 1) : start); break;
      case "Home": setCursor(0); break;
      case "End": setCursor(last); break;
      case "Enter":
      case " ":
        if (open) choose(active);
        else setCursor(start);
        break;
      case "Escape":
        if (!open) return;
        event.stopPropagation();
        setCursor(null);
        break;
      case "Tab":
        setCursor(null);
        return;
      default: {
        if (event.key.length !== 1 || event.altKey) return;
        const now = Date.now();
        const text = (now - search.current.time < 650 ? search.current.text : "") + event.key.toLocaleLowerCase();
        search.current = { text, time: now };
        const match = options.findIndex(option => option.label.toLocaleLowerCase().startsWith(text));
        if (match >= 0) setCursor(match);
      }
    }
    event.preventDefault();
  }

  return <>
    <button ref={trigger} id={id} type="button" role="combobox" className={styles.trigger}
      aria-label={label} aria-expanded={open} aria-required={required} aria-controls={open ? listId : undefined}
      aria-activedescendant={open ? listId + "-" + active : undefined} disabled={disabled || !options.length}
      onKeyDown={keyDown} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setCursor(open ? null : Math.max(selected, 0));
      }}>
      <span>{current?.label ?? "선택하세요"}</span>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    {name && <input type="hidden" name={name} value={current?.value ?? ""} disabled={disabled || !options.length} />}
    {open && createPortal(
      <div ref={menu} id={listId} role="listbox" aria-label={label} className={styles.list}>
        {options.map((option, index) => <div key={option.value} id={listId + "-" + index}
          role="option" aria-selected={index === selected} data-active={index === active}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option.label}</span>{index === selected && <span aria-hidden="true">✓</span>}
        </div>)}
      </div>,
      trigger.current?.closest("dialog") ?? document.body,
    )}
  </>;
}
