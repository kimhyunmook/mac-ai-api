"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./css/dialog.module.css";

export function Dialog({ open, title, onClose, busy = false, wide = false, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open === open) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className={styles.dialog} data-wide={wide || undefined} aria-labelledby={heading}
      onClose={() => { if (open) onClose(); }} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <header className={styles.header}>
        <h2 id={heading}>{title}</h2>
        <button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label="다이얼로그 닫기">×</button>
      </header>
      <div className={styles.body}>{children}</div>
    </dialog>
  );
}
