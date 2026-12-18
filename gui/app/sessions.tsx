import { memo, useMemo, useState } from "react";
import { CodeBlock, CopyButton } from "./code-block";
import { ExecutionResult, executionLabel, parseDiscovery, parseExecution, type Execution } from "./execution-result";
import type { MessageMetadata } from "./message-metadata";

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
  const execution = useMemo(() => executionResult(turn.response_body), [turn.response_body]);
  return (
    <details className="exchange" onToggle={(event) => {
      setExpanded(event.currentTarget.open);
      if (event.currentTarget.open) onExpand();
    }}>
      <summary><code>POST {turn.endpoint}</code><span className="exchange-summary-actions"><span>{turn.http_status ?? statusLabels[turn.status]}</span>{turn.endpoint === "/api/agent/chat" && <span className="execution-status" data-status={execution?.status ?? "unknown"}>{executionLabel(execution)}</span>}<CopyButton description="API 상세 정보 전체 복사" text={() => exchangeText(turn)} /></span></summary>
      {expanded && <div className="exchange-body">
        <div className="exchange-toolbar"><span>API 상세 정보</span><CopyButton label="전체 복사" text={() => exchangeText(turn)} /></div>
        {execution && <ExecutionResult execution={execution} />}
        <CodeBlock title="요청 JSON" value={JSON.stringify(turn.request_body, null, 2)} />
        <CodeBlock title={`응답 원문${turn.content_type ? ` · ${turn.content_type}` : ""}`} value={turn.response_body ?? "저장된 응답 본문이 없습니다."} />
        {turn.failure && <p className="error">{turn.failure}</p>}
      </div>}
    </details>
  );
});

function exchangeText(turn: Turn) {
  return `POST ${turn.endpoint}\n상태: ${turn.http_status ?? statusLabels[turn.status]}\n\n요청 JSON\n${JSON.stringify(turn.request_body, null, 2)}\n\n응답 원문 ${turn.content_type ?? ""}\n${turn.response_body ?? "저장된 응답 본문이 없습니다."}${turn.failure ? `\n\n오류: ${turn.failure}` : ""}`;
}

function executionResult(raw: string | null): Execution | null {
  if (!raw) return null;
  try {
    const result = JSON.parse(raw);
    const execution = parseExecution(result?.execution);
    if (execution) execution.discovery = parseDiscovery(result?.discovery);
    return execution ?? null;
  } catch { return null; }
}
