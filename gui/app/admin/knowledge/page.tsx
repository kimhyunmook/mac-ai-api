import { StudioNav } from "../../components/studio";
import { Knowledge } from "../../components/admin/knowledge";
import { dashboardQuery, type DashboardQuery } from "../data";
import styles from "../../components/admin/css/dashboard.module.css";

export const metadata = { title: "지식 임베딩 | Mac AI" };

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  await dashboardQuery(searchParams);
  return <>
    <StudioNav current="/admin" />
    <main className={styles.detailPage}>
      <div className={styles.detailContent}><Knowledge /></div>
    </main>
  </>;
}
