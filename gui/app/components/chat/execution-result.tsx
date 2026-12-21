export const executionLabels = { completed: "파일 작업 완료", partial: "파일 작업 일부 완료", failed: "파일 작업 실패", no_change: "파일 변경 없음", unknown: "작업 결과 미확인" };
type ExecutionStatus = Exclude<keyof typeof executionLabels, "unknown">;
export type Execution = { discovery?: Discovery; status: ExecutionStatus; completed: number; failed: number; actions: { path: string; verified: boolean; code?: string; diff?: string; provider?: string; destination?: string }[] };

export function parseExecution(value: unknown): Execution | undefined {
  if (typeof value !== "object" || value === null || !("status" in value) || !("actions" in value) || !("completed" in value) || !("failed" in value)) return undefined;
  const { status, actions, completed, failed } = value;
  if (typeof status !== "string" || !["completed", "partial", "failed", "no_change"].includes(status) || !Array.isArray(actions)) return undefined;
  const validActions: Execution["actions"] = [];
  for (const action of actions as unknown[]) {
    if (typeof action !== "object" || action === null || !("path" in action) || typeof action.path !== "string") continue;
    validActions.push({ path: action.path, verified: "verified" in action && action.verified === true,
      code: "code" in action && typeof action.code === "string" ? action.code : undefined,
      diff: "diff" in action && typeof action.diff === "string" ? action.diff : undefined,
      provider: "provider" in action && typeof action.provider === "string" ? action.provider : undefined,
      destination: "destination" in action && typeof action.destination === "string" ? action.destination : undefined });
  }
  return { status: status as ExecutionStatus, completed: typeof completed === "number" ? completed : 0,
    failed: typeof failed === "number" ? failed : 0, actions: validActions };
}

export function ExecutionResult({ execution }: { execution: Execution }) {
  return <div className="execution-details" aria-label="파일 작업 결과">
    {execution.discovery && <div className="discovery-result">
      <p><strong>{discoveryLabels[execution.discovery.status]}</strong> · 확인한 파일 {execution.discovery.files.length}개</p>
      <ul>{execution.discovery.files.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
      {execution.discovery.reason && <p>{execution.discovery.reason}</p>}
      <small>선택 폴더와 검색·읽기 한도 안에서 확인한 결과입니다.</small>
    </div>}
    <p>{executionLabels[execution.status]} · 검증 완료 {execution.completed} · 실패 {execution.failed}</p>
    {execution.actions.map((action, index) => <div key={`${action.path}-${index}`}>
      <p><code>{action.path}</code>{action.destination && <> → <code>{action.destination}</code></>}
        {" · "}{action.verified ? "검증 완료" : "미완료"}{action.provider === "mcp_filesystem" && " · MCP"}{action.code && ` · ${action.code}`}</p>
      {action.diff && <details><summary>변경 Diff</summary><pre className="mcp-file-diff">{action.diff}</pre></details>}
    </div>)}
  </div>;
}

export const discoveryLabels = { completed: "탐색 완료", not_found: "검색 범위 내 미발견", needs_clarification: "탐색 후 추가 확인 필요", failed: "탐색 실패" };
export type Discovery = { status: keyof typeof discoveryLabels; files: string[]; reason?: string };
export function parseDiscovery(value: unknown): Discovery | undefined {
  if (typeof value !== "object" || value === null || !("status" in value) || typeof value.status !== "string" || !Object.hasOwn(discoveryLabels, value.status) || !("files" in value) || !Array.isArray(value.files)) return undefined;
  return { status: value.status as Discovery["status"], files: value.files.filter((p: unknown): p is string => typeof p === "string").slice(0, 30), reason: "reason" in value && typeof value.reason === "string" ? value.reason : undefined };
}
export function executionLabel(execution: Execution | null | undefined) {
  return execution?.discovery ? discoveryLabels[execution.discovery.status] : executionLabels[execution?.status ?? "unknown"];
}
