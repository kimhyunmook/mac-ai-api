"use client";

import { isTauri } from "@tauri-apps/api/core";
import { useEffect } from "react";

export function HistoryShortcuts() {
  useEffect(() => {
    if (!isTauri()) return;
    function navigate(event: KeyboardEvent | MouseEvent, direction: number) {
      if (!direction || event.defaultPrevented) return;
      event.preventDefault();
      window.history.go(direction);
    }
    function keyboard(event: KeyboardEvent) {
      if (event.isComposing || event.repeat || event.ctrlKey || event.shiftKey) return;
      if (event.metaKey && !event.altKey) {
        navigate(event, event.code === "BracketLeft" ? -1 : event.code === "BracketRight" ? 1 : 0);
      } else if (event.altKey && !event.metaKey &&
        !(event.target instanceof Element && event.target.closest("input,textarea,[contenteditable]"))) {
        navigate(event, event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0);
      }
    }
    function mouse(event: MouseEvent) {
      navigate(event, event.button === 3 ? -1 : event.button === 4 ? 1 : 0);
    }
    window.addEventListener("keydown", keyboard);
    window.addEventListener("mouseup", mouse);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("mouseup", mouse);
    };
  }, []);
  return null;
}
