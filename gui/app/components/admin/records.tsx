"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { TableData } from "../../admin/data";
import { recordUrl } from "../../admin/links";
import styles from "./dashboard.module.css";

function Cell({ value }: { value: string | null }) {
  if (value === null) return <span className={styles.null}>NULL</span>;
  if (value === "") return <span className={styles.null}>빈 문자열</span>;
  return <span className={styles.cellText}>{value.slice(0, 180)}</span>;
}

export function Records({ data, offset }: { data: TableData; offset: number }) {
  const router = useRouter();
  if (!data.rows.length) return <p className={styles.empty}>이 페이지에 표시할 행이 없습니다.</p>;
  return (
    <div className={styles.tableViewport} tabIndex={0} role="region" aria-label={`${data.id} 레코드`}>
      <table>
        <thead><tr>
          <th scope="col">행</th>
          {data.columns.map((column) => <th key={column.name} scope="col">
            <span>{column.name}</span>
            <small>{column.type}{column.primary && " · PK"}</small>
          </th>)}
        </tr></thead>
        <tbody>
          {data.rows.map((row, index) => {
            const key = data.rowKeys?.[index];
            const href = key ? recordUrl(data.id, data.page, key) : undefined;
            const number = offset + index + 1;
            return <tr key={href ?? index} className={href ? styles.clickableRow : undefined} onClick={href ? (event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented
                || (event.target instanceof Element && event.target.closest("a"))
                || window.getSelection()?.toString()) return;
              router.push(href);
            } : undefined}>
              <th scope="row">
                {href ? <Link href={href} className={styles.rowLink} prefetch={false} aria-label={`${number}번째 행 상세 보기`}>
                  {number}<span aria-hidden="true"> ↗</span>
                </Link> : number}
              </th>
              {row.map((value, column) => <td key={data.columns[column].name}><Cell value={value} /></td>)}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}
