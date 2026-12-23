"use client";

import { useSearchParams } from "next/navigation";
import { useQueryDialog } from "../../../hooks/use-query-state";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog } from "../../dialog";
import { json, post } from "../../../hooks/api";
import styles from "./css/mcp.module.css";

type Server = { id: string; transport: "stdio" | "http"; endpoint: string | null; enabled: boolean; status: string; last_synced_at: string | null };
type Tool = {
  name: string; mcp_name: string; mcp_server_id: string; description: string;
  enabled: boolean; available: boolean; policy: "catalog" | "read" | "approved_write";
  input_schema: unknown; output_schema: unknown; skills: string[];
};
type Inventory = {
  servers: Server[]; tools: Tool[]; skills: { name: string }[];
  events: { id: number; tool_name: string; status: string; latency_ms: number; created_at: string }[];
};
const policyLabels = { catalog: "카탈로그만", read: "읽기 전용", approved_write: "요청별 승인" };
const statusLabels: Record<string, string> = { disconnected: "연결 끊김", connected: "연결됨", MCP_UNAVAILABLE: "연결 실패", MCP_RUNTIME_MISSING: "런타임 없음" };
const displayTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const query = ["mcp-inventory"] as const;

export function McpDashboard() {
  const cache = useQueryClient();
  const inventory = useQuery({ queryKey: query, queryFn: ({ signal }) => json<Inventory>("/api/mcp", { signal }),
    refetchInterval: 2500 });
  const modal = useQueryDialog();
  const selected = useSearchParams().get("tool");
  const tool = inventory.data?.tools.find((entry) => entry.name === selected);
  const update = useMutation({
    mutationFn: (payload: { action: "server" | "tool" | "sync" | "skill"; name: string; enabled?: boolean; skill?: string }) =>
      json("/api/mcp", post(payload)),
    onSettled: () => cache.invalidateQueries({ queryKey: query }),
  });
  if (inventory.isPending) return <p role="status">MCP 정보를 불러오는 중…</p>;
  if (!inventory.data) return <p role="alert">{inventory.error?.message ?? "MCP 정보를 불러오지 못했습니다."}</p>;
  const { servers, tools, skills, events } = inventory.data;
  return (
    <div className={styles.sections}>
      {update.error && <p role="alert" className={styles.error}>{update.error.message}</p>}
      {servers.map((server) => (
        <section key={server.id} className={styles.panel}>
          <header>
            <div><h2>{server.id === "filesystem" ? "공식 Filesystem" : server.id}</h2>
              <p>{server.endpoint ?? "로컬 stdio"} · {statusLabels[server.status] ?? server.status}
                {server.last_synced_at && ` · ${displayTime.format(new Date(server.last_synced_at))}`}</p></div>
            <div className={styles.actions}>
              <label><input type="checkbox" checked={server.enabled} disabled={update.isPending}
                onChange={(event) => update.mutate({ action: "server", name: server.id, enabled: event.target.checked })} /> 서버 사용</label>
              <button type="button" disabled={!server.enabled || update.isPending}
                onClick={() => update.mutate({ action: "sync", name: server.id })}>동기화</button>
            </div>
          </header>
          <div className={styles.tools}>
            {tools.filter((entry) => entry.mcp_server_id === server.id).map((entry) => (
              <div key={entry.name}>
                <div><strong>{entry.mcp_name}</strong><small>{entry.available ? policyLabels[entry.policy] : "서버에서 제거됨"}
                  {entry.skills.length > 0 && ` · ${entry.skills.join(", ")}`}</small></div>
                <div className={styles.actions}>
                  <label><input type="checkbox" aria-label={`${entry.mcp_name} 사용`} checked={entry.enabled}
                    disabled={update.isPending || (!entry.enabled && (!entry.available || entry.policy === "catalog"))}
                    onChange={(event) => update.mutate({ action: "tool", name: entry.name, enabled: event.target.checked })} /> 사용</label>
                  <button type="button" onClick={() => { update.reset(); modal.open({ tool: entry.name }); }}>스키마와 스킬</button>
                </div>
              </div>
            ))}
            {!tools.some((entry) => entry.mcp_server_id === server.id) && <p>서버를 켜고 동기화하면 도구 목록이 표시됩니다.</p>}
          </div>
        </section>
      ))}
      <section className={styles.panel}>
        <header><h2>최근 MCP 실행</h2></header>
        <div className={styles.tools}>
          {events.length ? events.map((event) => <div key={event.id}>
            <strong>{event.tool_name}</strong><small>{event.status === "running" ? "실행 중" : event.status === "ok" ? "완료" : event.status}
              {event.latency_ms > 0 && ` · ${Math.round(event.latency_ms)} ms`}</small>
          </div>) : <p>기록된 실행이 없습니다.</p>}
        </div>
      </section>
      <Dialog open={!!tool} title={tool?.mcp_name ?? "MCP 도구"} onClose={() => modal.close({ tool: null })}>
        {tool && <div className={styles.detail}>
          <p>{tool.description}</p>
          {!!skills.length && <fieldset disabled={update.isPending || tool.policy === "catalog" || !tool.available}>
            <legend>스킬 연결</legend>
            {skills.map(({ name }) => <label key={name}>
              <input type="checkbox" checked={tool.skills.includes(name)} onChange={(event) =>
                update.mutate({ action: "skill", name: tool.name, skill: name, enabled: event.target.checked })} /> {name}
            </label>)}
          </fieldset>}
          {update.error && <p role="alert" className={styles.error}>{update.error.message}</p>}
          <h3>입력 스키마</h3><pre>{JSON.stringify(tool.input_schema, null, 2)}</pre>
          {tool.output_schema != null && <><h3>출력 스키마</h3><pre>{JSON.stringify(tool.output_schema, null, 2)}</pre></>}
        </div>}
      </Dialog>
    </div>
  );
}
