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

export async function buildSessionContext(sessionId: string, prompt: string, model: string, dir: string | null) {
  const response = await sessionBackend(`/api/sessions/${sessionId}/compose`, {
    method: "POST", body: JSON.stringify({ prompt, model, dir }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as {error?:string} | null;
    throw new ContextError(body?.error || "저장된 대화 이력을 불러오지 못했습니다.", response.status);
  }
  return await response.json() as {messages: Message[]; summary: string | null; numCtx: number};
}
