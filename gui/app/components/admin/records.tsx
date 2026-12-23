"use client";

import { useState, type MouseEvent } from "react";
import { useContextMenu } from "./context-menu";
import { RecordDialog, type RowAction } from "./record-dialog";
import db from "./css/database.module.css";
import Link from "next/link";
import { changeQuery, useQueryDialog } from "../../hooks/use-query-state";
import { useRouter, useSearchParams } from "next/navigation";
import type { TableData } from "../../admin/data";
import { recordUrl, tableUrl } from "../../admin/links";
import styles from "./css/dashboard.module.css";

function Cell({ value }: { value: string | null }) {
  if (value === null) return <span className={styles.null}>NULL</span>;
  if (value === "") return <span className={styles.null}>빈 문자열</span>;
  return <span className={styles.cellText}>{value.slice(0, 180)}</span>;
}

export function Records({ data, offset, relationId }: { data: TableData; offset: number; relationId?: number | null }) {
  const { show, popup } = useContextMenu();
  const params = useSearchParams();
  const modal = useQueryDialog();
  const writable = !!relationId && !!data.revisions;
  const operation = params.get("action");
  // Match the exact revision, never a row position that may have changed on reload.
  const index = data.revisions?.findIndex(revision => JSON.stringify(revision) === params.get("revision")) ?? -1;
  const action: RowAction | undefined = operation === "insert" ? { type: "insert" }
    : (operation === "update" || operation === "delete") && index >= 0 ? { type: operation, index } : undefined;
  const clear = { action: null, revision: null, relation: null };
  function edit(next: RowAction) {
    modal.open({ action: next.type, relation: relationId,
      revision: next.type === "insert" ? null : JSON.stringify(data.revisions?.[next.index]) });
  }
  const [notice, setNotice] = useState("");
  const router = useRouter();

  function saved() {
    if (!action) return;
    changeQuery(clear, true);
    setNotice({ insert: "행을 추가했습니다.", update: "행을 수정했습니다.", delete: "행을 삭제했습니다." }[action.type]);
    if (action.type === "insert" && data.page > 1) router.replace(tableUrl(data.id));
    else if (action.type === "delete" && data.page > 1 && data.rows.length === 1 && !data.hasMore)
      router.replace(tableUrl(data.id, data.page - 1));
    router.refresh();
  }

  return <>
    <div className={db.recordBar}>
      <small>{data.orderBy?.length ? data.orderBy.join(" · ") + " ↓ 내림차순" : "정렬 기준 확인 필요"}</small>
      {notice && <small role="status">{notice}</small>}
      {writable && <button type="button" className={db.primary} onClick={() => edit({ type: "insert" })}>＋ 행 추가</button>}
    </div>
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
          {!data.rows.length && <tr><td colSpan={data.columns.length + 1}>이 페이지에 표시할 행이 없습니다.</td></tr>}
          {data.rows.map((row, index) => {
            const key = data.rowKeys?.[index];
            const href = key ? recordUrl(data.id, data.page, key) : undefined;
            const number = offset + index + 1;
            const options = (event: MouseEvent<HTMLElement>) => show(event, `${number}번째 행`, [
              { label: "상세 보기", run: () => href && router.push(href) },
              ...(writable ? [
                { label: "행 추가", run: () => edit({ type: "insert" }) },
                { label: "행 수정", run: () => edit({ type: "update", index }) },
                { label: "행 삭제", danger: true, run: () => edit({ type: "delete", index }) },
              ] : []),
            ]);
            return <tr onContextMenu={options} key={href ?? index} className={href ? styles.clickableRow : undefined} onClick={href ? (event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented
                || (event.target instanceof Element && event.target.closest("a"))
                || window.getSelection()?.toString()) return;
              router.push(href);
            } : undefined}>
              <th scope="row">
                <button className={db.more} type="button" aria-label={number + "번째 행 옵션"} aria-haspopup="menu" onClick={options}>⋯</button>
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
    {popup}
    {writable && action && String(relationId) === params.get("relation") &&
      <RecordDialog key={operation + "/" + params.get("revision")} data={data} relationId={relationId} action={action}
        onClose={() => modal.close(clear)} onSaved={saved} />}
  </>;
}
