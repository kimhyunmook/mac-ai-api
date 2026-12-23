"use client";

import { useEffect, useRef, type ReactNode } from "react";
import styles from "./css/step-flow.module.css";

export type FlowStep<Id extends string> = {
  id: Id;
  label: string;
  shortLabel?: string;
  title: string;
  description: string;
  hint?: string;
  complete?: boolean;
  nextBlocked?: string;
  disabled?: boolean;
  hideNext?: boolean;
  content: ReactNode;
};

export function StepFlow<Id extends string>({ label, steps, current, onChange, busy }: {
  label: string;
  steps: readonly FlowStep<Id>[];
  current: Id;
  onChange: (id: Id) => void;
  busy?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const previousId = useRef(current);
  useEffect(() => {
    if (current === previousId.current) return;
    previousId.current = current;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  const index = steps.findIndex(step => step.id === current);
  const active = steps[index];
  if (!active) return null;
  const next = steps[index + 1];
  const previous = steps.slice(0, index).reverse().find(step => !step.disabled);
  return <div className={styles.flow}>
    <nav aria-label={label}>
      <ol className={styles.rail}>
        {steps.map((step, i) => <li key={step.id}>
          <button type="button" aria-label={step.label + (step.complete ? " 완료" : "")} data-short={step.shortLabel ?? step.label} aria-current={current === step.id ? "step" : undefined}
            disabled={busy || step.disabled} data-complete={step.complete} onClick={() => onChange(step.id)}>
            <span className={styles.marker} aria-label={step.complete ? "완료" : undefined}>{step.complete ? "✓" : i + 1}</span>
            <span>{step.label}{step.hint && <small>{step.hint}</small>}</span>
          </button>
        </li>)}
      </ol>
    </nav>
    <section className={styles.body} aria-label={active.title}>
      <header>
        <span>{index + 1} / {steps.length} 단계</span>
        <h2 ref={heading} tabIndex={-1}>{active.title}</h2>
        <p>{active.description}</p>
      </header>
      {steps.map(step => <div key={step.id} hidden={step.id !== current}>{step.content}</div>)}
      {(previous || (next && !active.hideNext)) && <footer>
        {previous && <button type="button" disabled={busy} onClick={() => onChange(previous.id)}>← 이전</button>}
        {next && !active.hideNext && <div>
          {active.nextBlocked && <small role="status">{active.nextBlocked}</small>}
          <button type="button" disabled={busy || next.disabled || !!active.nextBlocked} onClick={() => onChange(next.id)}>{next.label} →</button>
        </div>}
      </footer>}
    </section>
  </div>;
}
