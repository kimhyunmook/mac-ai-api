import { StudioNav } from "../../components/studio";
import type { Metadata } from "next";
import Link from "next/link";
import { dashboardQuery, loadDatabase, type DashboardQuery } from "../data";
import { databaseUrl, tableUrl } from "../links";
import styles from "../../components/admin/css/dashboard.module.css";

export const metadata: Metadata = { title: "레코드 상세 | Mac AI" };

export default async function RecordPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const { table, page, key } = await dashboardQuery(searchParams);
  const result = table && key ? await loadDatabase(table, page, key) : null;
  const data = result?.data;
  const record = data?.rows[0];
  const back = table ? tableUrl(table, page) : databaseUrl;
  return (
    <>
      <StudioNav current="/admin/database" />
      <main className={styles.detailPage}>
        <div className={styles.detailContent}>
          <nav aria-label="레코드 탐색" className={styles.breadcrumb}>
            <Link href={databaseUrl} prefetch={false}>데이터베이스</Link>
            <span aria-hidden="true">/</span>
            <Link href={back} prefetch={false}>{table ?? "테이블 목록"}</Link>
          </nav>
          <header className={styles.header}>
            <div>
              <p className={styles.eyebrow}>PostgreSQL</p>
              <h1>레코드 상세</h1>
            </div>
            <div className={styles.headerActions}>
              <span className={styles.badge}>읽기 전용</span>
              <Link href={back} className={styles.button} prefetch={false}>← 목록으로 돌아가기</Link>
            </div>
          </header>
          {data && record ? <section className={styles.panel} aria-labelledby="record-table">
            <div className={styles.tableHeading}>
              <div>
                <span>테이블</span>
                <h2 id="record-table">{data.id}</h2>
              </div>
              <span>{data.columns.length}개 컬럼</span>
            </div>
            <dl className={styles.fields}>
              {data.columns.map((column, index) => {
                const value = record[index];
                const chars = value === null ? [] : Array.from(value);
                return <div key={column.name}>
                  <dt>{column.name}<small>{column.type}{column.primary && " · PK"}</small></dt>
                  <dd>{value === null ? <span className={styles.null}>NULL</span>
                    : value === "" ? <span className={styles.null}>빈 문자열</span>
                    : <pre>{chars.slice(0, data.valueLimit).join("")}</pre>}
                    {chars.length > data.valueLimit && <small>앞 {data.valueLimit.toLocaleString("ko-KR")}자 표시</small>}
                  </dd>
                </div>;
              })}
            </dl>
          </section> : <section className={styles.panel} role="status">
            <div className={styles.empty}>
              <h2>{result?.error ? "데이터를 불러올 수 없습니다" : "레코드를 찾을 수 없습니다"}</h2>
              <p>{result?.error ?? "목록으로 돌아가 행을 다시 선택해 주세요."}</p>
            </div>
          </section>}
        </div>
      </main>
    </>
  );
}
