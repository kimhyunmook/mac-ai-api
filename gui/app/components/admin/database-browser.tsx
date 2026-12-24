"use client";

import { useState, useTransition, type MouseEvent } from "react";
import { useQueryInput, useQueryDialog } from "../../hooks/use-query-state";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Table, TableData } from "../../admin/data";
import { databaseUrl, tableUrl } from "../../admin/links";
import { Pagination } from "../pagination";
import { Icon } from "../studio";
import { Records } from "./records";
import { useContextMenu } from "./context-menu";
import { TableDialog } from "./table-dialog";
import styles from "./css/dashboard.module.css";
import db from "./css/database.module.css";

const categories = [
  { label: "대화", tables: ["chat_sessions", "chat_turns", "chat_messages", "chat_embeddings"] },
  { label: "지식 임베딩", tables: ["knowledge_documents", "knowledge_embeddings"] },
  { label: "스킬과 도구", tables: ["skills", "skill_resources", "skill_tools", "tools", "mcp_servers", "mcp_tool_events"] },
  { label: "모델", tables: ["model_catalog", "model_settings", "embedding_settings", "runtime_model_catalog"] },
  { label: "데이터와 학습", tables: ["datasets", "dataset_versions", "training_jobs", "trained_model_versions", "hf_import_jobs"] },
];

function group(table: Table) {
  if (table.dropId) return "사용자";
  return categories.find(item => item.tables.includes(table.name))?.label ?? "시스템 및 기타";
}

export function DatabaseBrowser({ tables, data, error }: { tables: Table[]; data: TableData | null; error?: string }) {
  const router = useRouter();
  const { show, popup } = useContextMenu();
  const params = useSearchParams();
  const modal = useQueryDialog();
  const action = params.get("action");
  const rename = action === "rename";
  const [pending, transition] = useTransition();
  const [query, filterInput] = useQueryInput();
  const dialog = action === "create" ? "create" : rename || action === "drop"
    ? tables.find(item => item.dropId && String(item.dropId) === params.get("target")) : null;
  function openTable(action: "create" | "rename" | "drop", item?: Table) {
    modal.open({ action, target: item?.dropId });
  }
  const [notice, setNotice] = useState("");
  const active = tables.find(item => item.id === data?.id);
  const term = query.trim().toLowerCase();
  const filtered = tables.filter(item => [item.id, group(item)].some(text => text.toLowerCase().includes(term)));
  const offset = data ? (data.page - 1) * data.pageSize : 0;
  const custom = tables.filter(item => item.dropId).length;
  const ready = !error && (!tables.length || tables[0].dropId !== undefined);

  function options(event: MouseEvent<HTMLElement>, item: Table) {
    show(event, item.id, [
      { label: "테이블 열기", run: () => { router.push(tableUrl(item.id)); } },
      { label: "테이블 생성", run: () => openTable("create") },
      ...(item.dropId ? [
        { label: "이름 변경", run: () => openTable("rename", item) },
        { label: "테이블 삭제", danger: true, run: () => openTable("drop", item) },
      ] : []),
    ]);
  }

  function changed(id: string) {
    const created = dialog === "create";
    setNotice(rename ? `${id}(으)로 이름을 변경했습니다.` : `${id} 테이블을 ${created ? "생성" : "삭제"}했습니다.`);
    transition(() => {
      router.replace(created || rename ? tableUrl(id) : databaseUrl);
      router.refresh();
    });
  }

  return <>
    <header className={styles.overviewHeader}>
      <div><p className={styles.eyebrow}>MAC AI / POSTGRESQL</p><h1>데이터베이스</h1></div>
      <div className={db.actions}>
        <button className={styles.button} disabled={pending} onClick={() => transition(() => router.refresh())}>
          {pending ? "갱신 중…" : "새로고침"}
        </button>
        <button className={db.primary} disabled={pending || !ready} onClick={() => openTable("create")}>＋ 테이블 생성</button>
      </div>
    </header>
    {notice && <p role="status" className={db.notice}>{notice}</p>}
    {error ? <p role="alert" className="error">{error}</p> : <>
      {!ready && <p className="hint">테이블 관리 기능을 사용하려면 최신 백엔드로 다시 시작하세요.</p>}
      <dl className={styles.metrics}>
        <div><dt>전체 테이블</dt><dd>{tables.length}</dd></div>
        <div><dt>사용자 테이블</dt><dd>{ready ? custom : "—"}</dd></div>
        <div><dt>보호된 테이블</dt><dd>{ready ? tables.length - custom : "—"}</dd></div>
      </dl>
      <section className={styles.panel} aria-label="테이블 탐색">
        <div className={db.toolbar}>
          <label className={db.search}>
            <Icon name="search" />
            <input type="search" {...filterInput}
              aria-label="테이블 검색" placeholder="테이블명, 스키마 또는 분류 검색" />
          </label>
          {active && !term ? <Link href={databaseUrl} className={styles.button} prefetch={false}>전체 목록</Link>
            : <span role="status">{filtered.length}개 테이블</span>}
        </div>
        {(!active || term) && <div className={db.list}>
          {!filtered.length && <p className={styles.empty}>{term ? "검색 결과가 없습니다." : "조회할 테이블이 없습니다."}</p>}
          {filtered.map(item => <div className={db.row} key={item.id} onContextMenu={event => options(event, item)}>
            <Link href={tableUrl(item.id)} prefetch={false} onClick={() => { setNotice(""); }}>
              <Icon name="database" size={19} />
              <span><strong>{item.name}</strong><small>{item.schema} · {group(item)}</small></span>
              <Icon name="arrow" size={16} />
            </Link>
            {item.dropId ? <button className={db.remove} disabled={pending} aria-label={item.id + " 삭제"}
              onClick={() => openTable("drop", item)}>삭제</button> : <span className={styles.badge}>보호됨</span>}
            <button className={db.more} type="button" aria-haspopup="menu" aria-label={item.id + " 옵션"} onClick={event => options(event, item)}>⋯</button>
          </div>)}
        </div>}
        {data && active && !term && <>
          <div className={styles.tableHeading} onContextMenu={event => options(event, active)}>
            <div><span>{active.schema} · {group(active)}</span><h2>{active.name}</h2></div>
            <div className={db.actions}>
              <span>{data.columns.length}개 컬럼 · {data.rows.length ? `${offset + 1}–${offset + data.rows.length}행` : "0행"}</span>
              {active.dropId ? <button className={db.remove} disabled={pending} onClick={() => openTable("drop", active)}>테이블 삭제</button>
                : <span className={styles.badge}>보호됨</span>}
              <button className={db.more} type="button" aria-haspopup="menu" aria-label="테이블 옵션" onClick={event => options(event, active)}>⋯</button>
            </div>
          </div>
          <Records relationId={active.dropId} key={data.id + "/" + data.page} data={data} offset={offset} />
          <footer className={styles.footer}>
            <Pagination label="테이블 행 페이지" page={data.page} hasNext={data.hasMore}
              hrefForPage={page => tableUrl(data.id, page)} showSinglePage />
          </footer>
        </>}
      </section>
    </>}
    {popup}
    {dialog && <TableDialog target={dialog} rename={rename} onClose={() => modal.close({ action: null, target: null })} onChanged={changed} />}
  </>;
}
