import { memo, useMemo, useState } from "react";
import { CodeBlock, CopyButton } from "../code-block";
import { ExecutionResult, executionLabel, parseDiscovery, parseExecution, type Execution } from "./execution-result";
import type { MessageMetadata } from "../../lib/message-metadata";

export type Session = { id: string; title: string; dir: string | null; updated_at: string };

export type StoredMessage = { role: "user" | "assistant"; content: string; references?: string[]; dir?: string | null; execution?: Execution } & MessageMetadata;
export type Turn = {
  id: string;
  status: "pending" | "completed" | "failed" | "cancelled";
  endpoint: string;
  request_body: unknown;
  response_body: string | null;
  http_status: number | null;
  content_type: string | null;
  failure: string | null;
  created_at: string;
  messages: StoredMessage[];
};
export type SessionDetail = Session & { turns: Turn[] };

const statusLabels: Record<Turn["status"], string> = {
  completed: "완료", pending: "진행 중", failed: "실패", cancelled: "취소됨",
};

export const Exchange = memo(function Exchange({ turn, onExpand }: { turn: Turn; onExpand: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const trace = useMemo(() => turn.endpoint === "/api/agent/chat" ? agentTrace(turn.response_body) : null,
    [turn.endpoint, turn.response_body]);
  const execution = trace?.execution;
  return (
    <details className="exchange" onToggle={(event) => {
      setExpanded(event.currentTarget.open);
      if (event.currentTarget.open) onExpand();
    }}>
      <summary><code>POST {turn.endpoint}</code>
        <span className="exchange-summary-actions">
          <span>{turnStatus(turn)}</span>
          {!!trace?.events.length && <span>도구 기록 {trace.events.length}건</span>}
          {execution && (execution.discovery || execution.actions.length > 0) &&
            <span className="execution-status" data-status={execution.status}>{executionLabel(execution)}</span>}
          <CopyButton description="API 상세 정보 전체 복사" text={() => exchangeText(turn)} />
        </span>
      </summary>
      {expanded && <div className="exchange-body">
        <div className="exchange-toolbar"><span>API 상세 정보</span><CopyButton label="전체 복사" text={() => exchangeText(turn)} /></div>
        {trace?.reason && <p>종료 사유 · <code>{trace.reason}</code></p>}
        {!!trace?.events.length && <ol className="tool-trace" aria-label="도구 호출 기록">
          {trace.events.map((event, index) => <li key={index}>
            <code>{event.name}</code> · {event.label}
            {event.ms != null && <> · {event.ms} ms</>}
          </li>)}
        </ol>}
        {execution && (execution.discovery || execution.actions.length > 0) && <ExecutionResult execution={execution} />}
        <CodeBlock title="요청 JSON" value={JSON.stringify(turn.request_body, null, 2)} />
        <CodeBlock title={`응답 원문${turn.content_type ? ` · ${turn.content_type}` : ""}`} value={turn.response_body ?? "저장된 응답 본문이 없습니다."} />
        {turn.response_body?.startsWith('{"recording_truncated":true}') &&
          <p className="hint">원문이 384 KiB를 넘어 종료 정보만 기록했습니다.</p>}
      </div>}
    </details>
  );
});

function turnStatus(turn: Turn) {
  return [turn.http_status, statusLabels[turn.status]].filter(Boolean).join(" · ");
}

function exchangeText(turn: Turn) {
  return `POST ${turn.endpoint}\n상태: ${turnStatus(turn)}\n\n요청 JSON\n${JSON.stringify(turn.request_body, null, 2)}\n\n응답 원문 ${turn.content_type ?? ""}\n${turn.response_body ?? "저장된 응답 본문이 없습니다."}${turn.failure ? `\n\n오류: ${turn.failure}` : ""}`;
}

function agentTrace(raw: string | null) {
  if (!raw) return null;
  try {
    const result = JSON.parse(raw);
    const execution = parseExecution(result?.execution);
    if (execution) execution.discovery = parseDiscovery(result?.discovery);
    const events: { name: string; label: string; ms?: number }[] = [];
    for (const event of Array.isArray(result?.tool_events) ? result.tool_events : []) {
      if (typeof event?.name !== "string") continue;
      const value = event.result;
      const label = event.source === "timeout" ? "시간 초과"
        : value?.error || value?.verified === false || value?.accepted === false ? "실패"
        : value?.reused ? "이전 결과 사용" : value?.verified ? "검증 완료" : "결과 수신";
      events.push({
        name: event.source === "mcp" ? "MCP · " + event.name : event.name,
        label, ms: Number.isFinite(event.latency_ms) ? event.latency_ms : undefined,
      });
    }
    return { execution, events, reason: typeof result?.stop_reason === "string" ? result.stop_reason : undefined };
  } catch { return null; }
}
