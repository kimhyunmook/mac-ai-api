import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./css/pagination.module.css";

type PaginationProps = {
  label: string;
  page: number;
  hasNext: boolean;
  /** Highest page confirmed by the current response, even if the total is unknown. */
  lastKnownPage?: number;
  groupSize?: number;
  showSinglePage?: boolean;
} & (
  | { hrefForPage: (page: number) => string; onPageChange?: never }
  | { onPageChange: (page: number) => void; hrefForPage?: never }
);

function Chevron({ back = false }: { back?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d={back ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Pagination({
  label, page, hasNext, lastKnownPage, groupSize, showSinglePage, hrefForPage, onPageChange,
}: PaginationProps) {
  if (!showSinglePage && page === 1 && !hasNext) return null;

  const last = Math.max(page, lastKnownPage ?? page + Number(hasNext));
  const start = groupSize
    ? page - (page - 1) % groupSize
    : Math.max(1, Math.min(page - 2, last - 4));
  const end = Math.min(last, start + (groupSize ?? 5) - 1);

  function control(target: number, name: string, content: ReactNode, disabled = false) {
    const current = page === target;
    const props = {
      className: styles.control,
      "aria-label": name,
      "aria-current": current ? "page" as const : undefined,
      children: content,
    };
    if (disabled) return <button type="button" disabled {...props} />;
    if (hrefForPage) return <Link href={hrefForPage(target)} prefetch={false} {...props} />;
    return <button type="button" {...props} onClick={() => onPageChange(target)} />;
  }

  return (
    <nav className={styles.pagination} aria-label={label}>
      <div className={styles.bar}>
        {control(page - 1, "이전 페이지", <Chevron back />, page === 1)}
        <div className={styles.numbers}>
          {start > 1 && <>
            {control(1, "첫 페이지", 1)}
            {start > 2 && <span aria-hidden="true">…</span>}
          </>}
          {Array.from({ length: end - start + 1 }, (_, i) => start + i).map(n =>
            <span key={n} data-distance={Math.abs(page - n)}>{control(n, n + "페이지", n)}</span>
          )}
        </div>
        {control(page + 1, "다음 페이지", <Chevron />, !hasNext)}
      </div>
    </nav>
  );
}
