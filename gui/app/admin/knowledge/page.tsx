import { StudioNav } from "../../components/studio";
import { Knowledge } from "../../components/admin/knowledge";
import { dashboardQuery, type DashboardQuery } from "../data";

export const metadata = { title: "지식 임베딩 | Mac AI" };

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  await dashboardQuery(searchParams);
  return <>
    <StudioNav current="/admin" />
    <Knowledge />
  </>;
}
