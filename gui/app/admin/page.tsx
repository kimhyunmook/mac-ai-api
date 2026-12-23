import type { Metadata } from "next";
import { StudioNav } from "../components/studio";
import { Overview } from "../components/admin/overview";
import { redirect } from "next/navigation";
import { dashboardQuery, type DashboardQuery } from "./data";
import { tableUrl } from "./links";
import styles from "../components/admin/css/dashboard.module.css";

export const metadata: Metadata = { title: "대시보드 홈 | Mac AI" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const { table, page } = await dashboardQuery(searchParams);
  if (table) redirect(tableUrl(table, page));
  return (
    <>
      <StudioNav current="/admin" />
      <main className={styles.detailPage}>
        <div className={styles.detailContent}><Overview /></div>
      </main>
    </>
  );
}
