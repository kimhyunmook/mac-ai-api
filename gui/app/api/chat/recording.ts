import type { Activity } from "../../lib/activity";
import { replyFailure, replyStream, TurnCancelled } from "../../lib/chat-stream";
import { sessionBackend } from "../sessions/store";

type Outcome = "completed" | "failed" | "cancelled";
type Finish = {
  status: Outcome;
  http_status?: number;
  content_type?: string | null;
  response_body?: string;
  failure?: string;
  assistant?: string;
  references?: string[];
};

export function recorder(path: string) {
  let saved: Promise<void> | undefined;
  return (result: Finish) => {
    saved ??= (async () => {
      const body = JSON.stringify(result);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await sessionBackend(path, { method: "PUT", body });
          const ok = response.ok;
          await response.body?.cancel();
          if (ok) return;
          if (response.status < 500) break;
        } catch {
          // A second PUT can safely retry a lost acknowledgment.
        }
      }
      throw new Error("대화 기록을 저장하지 못했습니다.");
    })();
    return saved;
  };
}

const MAX_CAPTURE_BYTES = 384 * 1024;

export function recordStream(
  upstream: Response,
  signal: AbortSignal,
  finish: (result: Finish) => Promise<void>,
  agent = false,
) {
  const reader = upstream.body!.getReader();
  const activities: Activity[] = [];
  const updates: Activity[] = [];
  const stream = replyStream(undefined, event => {
    if (!agent) return;
    updates.push(event);
    if (event.stage === "plan" || event.stage === "result") activities.push(event);
  });
  let captured = "";
  let capturedBytes = 0;
  let truncated = false;
  let cancelled = false;
  let assistant = "";
  let references: string[] = [];

  function capture(text: string) {
    if (truncated) return;
    capturedBytes += Buffer.byteLength(text);
    if (capturedBytes > MAX_CAPTURE_BYTES) {
      truncated = true;
      captured = '{"recording_truncated":true}\n';
      return;
    }
    captured += text;
  }

  function save(status: Outcome, reason?: string) {
    return finish({
      status,
      http_status: upstream.status,
      content_type: upstream.headers.get("content-type"),
      response_body: agent && !captured ? JSON.stringify({ activities }) : captured,
      failure: reason,
      assistant: assistant || undefined,
      references,
    });
  }

  const encoder = new TextEncoder();
  function flushUpdates(controller: ReadableStreamDefaultController<Uint8Array>) {
    for (const activity of updates) controller.enqueue(encoder.encode(JSON.stringify({ activity }) + "\n"));
    updates.length = 0;
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const chunk = await reader.read();
          if (cancelled) return;
          if (signal.aborted) {
            await reader.cancel().catch(() => {});
            await save("cancelled", "사용자가 요청을 취소했습니다.");
            controller.close();
            return;
          }
          if (chunk.done) break;
          const text = stream.push(chunk.value);
          if (!agent) {
            capture(text);
            controller.enqueue(chunk.value);
            return;
          }
          // Wait for a complete activity frame, including across split UTF-8 sequences.
          if (updates.length) {
            flushUpdates(controller);
            return;
          }
        }
        const { content, terminal } = stream.end();
        // Agent consumers expect the complete final JSON, including tool evidence and activity history.
        if (agent) captured = JSON.stringify(terminal);
        assistant = content;
        references = terminal.references_read ?? [];
        if (truncated) {
          const { done, done_reason, eval_count, prompt_eval_count } = terminal;
          const metadata = { done, done_reason, eval_count, prompt_eval_count };
          captured += JSON.stringify(metadata) + "\n";
        }
        const failure = replyFailure(terminal);
        await save(failure ? "failed" : "completed", failure);
        if (!cancelled) {
          if (agent) {
            flushUpdates(controller);
            controller.enqueue(encoder.encode(captured + "\n"));
          }
          controller.close();
        }
      } catch (cause) {
        if (cancelled) return;
        const reason = cause instanceof Error ? cause.message : "응답 스트림이 중단되었습니다.";
        await reader.cancel().catch(() => {});
        await save(signal.aborted || cause instanceof TurnCancelled ? "cancelled" : "failed", reason).catch(console.error);
        if (!cancelled) {
          if (agent) flushUpdates(controller);
          controller.enqueue(encoder.encode("\n" + JSON.stringify({ error: reason }) + "\n"));
          controller.close();
        }
      }
    },
    async cancel() {
      cancelled = true;
      await reader.cancel().catch(() => {});
      await save("cancelled", "사용자가 요청을 취소했습니다.").catch(console.error);
    },
  });
}
