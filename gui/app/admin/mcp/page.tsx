import type { Metadata } from "next";
import Link from "next/link";
import { dashboardQuery } from "../data";
import { McpDashboard } from "../../components/admin/mcp/mcp-dashboard";
import styles from "../../components/admin/dashboard.module.css";

export const metadata: Metadata = { title: "MCP 도구 | Mac AI" };
export default async function McpPage() {
  await dashboardQuery(Promise.resolve({}));
  return (
    <main className={styles.detailPage}>
      <div className={styles.detailContent}>
        <nav className={styles.breadcrumb} aria-label="관리 화면">
          <Link href="/admin" prefetch={false}>← 대시보드 홈</Link>
        </nav>
        <header className={styles.header}><h1>MCP 도구</h1></header>
        <McpDashboard />
      </div>
    </main>
  );
}
