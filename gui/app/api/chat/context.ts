import { isActivity } from "../../lib/activity";
import type { Report } from "./progress";
import { sessionBackend } from "../sessions/store";

type Message = { role: "user" | "assistant"; content: string };
export class ContextError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function configuredContextTokens() {
  const configured = Number.parseInt(process.env.AI_CONTEXT_TOKENS ?? "65536", 10);
  return Number.isInteger(configured) && configured >= 2048 && configured <= 262_144 ? configured : 65536;
}

export function configuredOutputTokens(numCtx: number) {
  const configured = Number(process.env.AI_MAX_OUTPUT_TOKENS ?? "8192");
  const output = Number.isInteger(configured) && configured >= 256 && configured <= 65536 ? configured : 8192;
  return Math.min(output, Math.floor(numCtx / 4));
}

type Context = { messages: Message[]; summary: string | null; sessionMemory: string | null; numCtx: number };

export async function buildSessionContext(
  sessionId: string, prompt: string, model: string, dir: string | null, signal: AbortSignal, report?: Report,
): Promise<Context> {
  const configured = Number(process.env.AI_REQUEST_TIMEOUT_SECONDS ?? "600");
  const timeout = Number.isInteger(configured) && configured >= 30 && configured <= 3600 ? configured : 600;
  const response = await sessionBackend(`/api/sessions/${sessionId}/compose`, {
    headers: report ? { Accept: "application/x-ndjson" } : undefined,
    method: "POST", body: JSON.stringify({ prompt, model, dir }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout * 1000)]),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as {error?:string} | null;
    throw new ContextError(body?.error || "저장된 대화 이력을 불러오지 못했습니다.", response.status);
  }
  if (!report || !response.headers.get("content-type")?.startsWith("application/x-ndjson")) return response.json();
  if (!response.body) throw new ContextError("대화 기록 응답이 비었습니다.", 502);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let result: Context | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      const lines = (pending + (value ?? "")).split("\n");
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const frame = JSON.parse(line);
        if (frame.error) throw new ContextError(frame.error, frame.status || 502);
        if (isActivity(frame.activity)) await report(frame.activity);
        else if (Array.isArray(frame.context?.messages)) result = frame.context;
      }
      if (done) break;
    }
    if (!result) throw new ContextError("대화 기록 수신이 중단되었습니다.", 502);
    return result;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
