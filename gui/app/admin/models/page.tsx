import type { Metadata } from "next";
import { StudioNav } from "../../components/studio";
import { ModelSettings } from "../../components/models/model-settings";
import { dashboardQuery, type DashboardQuery } from "../data";
import styles from "../../components/admin/css/dashboard.module.css";

export const metadata: Metadata = { title: "채팅 모델 설정 | Mac AI" };

export default async function ModelsPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  await dashboardQuery(searchParams);
  return <>
    <StudioNav current="/admin" />
    <main className={styles.detailPage}>
      <div className={styles.detailContent}><ModelSettings /></div>
    </main>
  </>;
}
