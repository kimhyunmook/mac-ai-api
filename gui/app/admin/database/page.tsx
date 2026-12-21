import type { Metadata } from "next";
import Link from "next/link";
import { ResizableSidebar } from "../../components/resizable-sidebar";
import { dashboardQuery, loadDatabase, type DashboardQuery, type Table } from "../data";
import { databaseUrl, tableUrl } from "../links";
import { Records } from "../../components/admin/records";
import styles from "../../components/admin/dashboard.module.css";

export const metadata: Metadata = { title: "데이터베이스 | Mac AI" };

const groups: { label: string; tables: string[] }[] = [
  { label: "대화", tables: ["chat_sessions", "chat_turns", "chat_messages"] },
  { label: "스킬과 도구", tables: ["skills", "skill_resources", "skill_tools", "tools"] },
  { label: "모델", tables: ["model_catalog", "model_settings", "runtime_model_catalog"] },
  { label: "데이터와 학습", tables: ["datasets", "dataset_versions", "training_jobs", "trained_model_versions"] },
];

function TableLinks({ label, tables, active }: { label: string; tables: Table[]; active?: string }) {
  if (!tables.length) return null;
  return (
    <section className={styles.group}>
      <h2>{label}</h2>
      {tables.map((table) => (
        <Link key={table.id} href={tableUrl(table.id)} prefetch={false}
          aria-current={table.id === active ? "page" : undefined} title={table.id}>
          <span className={styles.tableIcon} aria-hidden="true">▦</span>
          <span>{table.name}</span>
        </Link>
      ))}
    </section>
  );
}

export default async function DatabasePage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const { table, page } = await dashboardQuery(searchParams);
  const { tables, data, error } = await loadDatabase(table ?? "", page);
  const active = tables.find((entry) => entry.id === data?.id);
  const grouped = groups.map((group) => ({
    label: group.label,
    tables: group.tables.flatMap((name) => tables.filter((entry) => entry.schema === "mac_ai" && entry.name === name)),
  }));
  const other = tables.filter((entry) => entry.schema !== "mac_ai" || !groups.some((group) => group.tables.includes(entry.name)));
  const sections = [...grouped, { label: "시스템 및 기타", tables: other }];
  const offset = data ? (data.page - 1) * data.pageSize : 0;
  const records = data?.rows.length ? `${(offset + 1).toLocaleString("ko-KR")}–${(offset + data.rows.length).toLocaleString("ko-KR")}` : "0";

  return (
    <ResizableSidebar className={styles.dashboard} sidebarClassName={styles.sidebar}
      label="데이터베이스 탐색" storageId="database" defaultWidth={236} collapseAt="wide"
      sidebar={<>
        <Link href="/admin" className={styles.brand} prefetch={false} aria-label="Mac AI 대시보드 홈">
          <span aria-hidden="true">▤</span> Mac AI
        </Link>
        <nav aria-label="데이터베이스 테이블" className={styles.nav}>
          <Link href="/admin" prefetch={false} className={styles.homeLink}>대시보드 홈</Link>
          {active && sections.map((section) => <TableLinks key={section.label} label={section.label} tables={section.tables} active={active?.id} />)}
        </nav>
        <Link href="/training" className={styles.back} prefetch={false}>모델 학습</Link>
        <Link href="/" className={styles.back} prefetch={false}>← 채팅으로 돌아가기</Link>
      </>}>
      <main className={styles.main}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>PostgreSQL</p>
            <h1>데이터베이스</h1>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.badge}>읽기 전용</span>
            <a href={data ? tableUrl(data.id, data.page) : databaseUrl} className={styles.button}>새로고침</a>
          </div>
        </header>

        {error ? <section className={styles.panel} role="alert"><div className={styles.empty}>
          <h2>데이터를 불러올 수 없습니다</h2><p>{error}</p>
        </div></section> : <>
          {data && active && <dl className={styles.metrics}>
            <div><dt>전체 테이블</dt><dd>{tables.length}</dd></div>
            <div><dt>선택한 테이블의 컬럼</dt><dd>{data?.columns.length ?? "—"}</dd></div>
            <div><dt>현재 표시 행</dt><dd>{records}</dd></div>
          </dl>}
          {data && active ? <section className={styles.panel} aria-labelledby="table-title">
            <div className={styles.tableHeading}>
              <div>
                <span>{active.schema}</span>
                <h2 id="table-title">{active.name}</h2>
              </div>
              <span className={styles.subtle}>페이지당 {data.pageSize}행</span>
            </div>
            <Records key={data.id + "/" + data.page} data={data} offset={offset} />
            <footer className={styles.footer} aria-label="행 페이지 이동">
              <span>페이지 {data.page.toLocaleString("ko-KR")}</span>
              <div>
                {data.page > 1 ? <Link className={styles.button} href={tableUrl(data.id, data.page - 1)} prefetch={false}>‹ 이전</Link>
                  : <span className={styles.disabled}>‹ 이전</span>}
                {data.hasMore ? <Link className={styles.button} href={tableUrl(data.id, data.page + 1)} prefetch={false}>다음 ›</Link>
                  : <span className={styles.disabled}>다음 ›</span>}
              </div>
            </footer>
          </section> : <section className={styles.panel} aria-labelledby="database-tables">
            <div className={styles.overviewHeading}>
              <h2 id="database-tables">테이블 선택</h2>
              <p>전체 {tables.length}개</p>
            </div>
            {tables.length > 0 ? <div className={styles.overviewTables}>
              {sections.map((section) => <TableLinks key={section.label} label={section.label} tables={section.tables} />)}
            </div> : <p className={styles.empty}>조회할 테이블이 없습니다.</p>}
          </section>}
        </>}
      </main>
    </ResizableSidebar>
  );
}
