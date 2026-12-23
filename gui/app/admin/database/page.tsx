import type { Metadata } from "next";
import { StudioNav } from "../../components/studio";
import { DatabaseBrowser } from "../../components/admin/database-browser";
import { dashboardQuery, loadDatabase, type DashboardQuery } from "../data";
import styles from "../../components/admin/css/dashboard.module.css";

export const metadata: Metadata = { title: "데이터베이스 | Mac AI" };

export default async function DatabasePage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const { table, page } = await dashboardQuery(searchParams);
  const inventory = await loadDatabase(table ?? "", page);
  return <>
    <StudioNav current="/admin/database" />
    <main className={styles.detailPage}>
      <div className={styles.detailContent}>
        <DatabaseBrowser {...inventory} />
      </div>
    </main>
  </>;
}
