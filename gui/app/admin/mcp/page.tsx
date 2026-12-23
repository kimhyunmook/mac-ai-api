import type { Metadata } from "next";
import { StudioNav } from "../../components/studio";
import { dashboardQuery } from "../data";
import { McpDashboard } from "../../components/admin/mcp/mcp-dashboard";
import styles from "../../components/admin/css/dashboard.module.css";

export const metadata: Metadata = { title: "MCP 도구 | Mac AI" };
export default async function McpPage() {
  await dashboardQuery(Promise.resolve({}));
  return (
    <>
      <StudioNav current="/admin/mcp" />
      <main className={styles.detailPage}>
        <div className={styles.detailContent}>
          <header className={styles.header}><h1>MCP 도구</h1></header>
          <McpDashboard />
        </div>
      </main>
    </>
  );
}
