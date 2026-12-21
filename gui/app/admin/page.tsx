import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { dashboardQuery, type DashboardQuery } from "./data";
import { databaseUrl, tableUrl } from "./links";
import styles from "../components/admin/dashboard.module.css";

export const metadata: Metadata = { title: "대시보드 홈 | Mac AI" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const { table, page } = await dashboardQuery(searchParams);
  if (table) redirect(tableUrl(table, page));
  return (
    <main className={styles.detailPage}>
      <div className={styles.detailContent}>
        <nav aria-label="대시보드 탐색" className={styles.breadcrumb}>
          <Link href="/admin" className={styles.brand} prefetch={false}><span aria-hidden="true">▤</span> Mac AI</Link>
          <Link href="/admin/mcp" prefetch={false}>MCP 도구</Link>
          <Link href="/" prefetch={false}>← 채팅</Link>
        </nav>
        <header className={styles.header}><h1>대시보드 홈</h1></header>
        <nav aria-label="관리 메뉴">
          <ul className={styles.menu}>
            <li><Link href="/training" prefetch={false}>
              <div><h2>모델 학습</h2><p>데이터셋 등록, 학습 설정, 작업 기록</p></div>
              <span aria-hidden="true">→</span>
            </Link></li>
            <li><Link href={databaseUrl} prefetch={false}>
              <div><h2>데이터베이스</h2><p>테이블 선택과 레코드 조회</p></div>
              <span aria-hidden="true">→</span>
            </Link></li>
          </ul>
        </nav>
      </div>
    </main>
  );
}
