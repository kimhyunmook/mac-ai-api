import { replyFailure, replyStream } from "../../lib/chat-stream";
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
) {
  const reader = upstream.body!.getReader();
  const stream = replyStream();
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
      response_body: captured,
      failure: reason,
      assistant: assistant || undefined,
      references,
    });
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (cancelled) return;
        if (signal.aborted) {
          await reader.cancel().catch(() => {});
          await save("cancelled", "사용자가 요청을 취소했습니다.");
          controller.close();
          return;
        }
        if (!chunk.done) {
          capture(stream.push(chunk.value));
          controller.enqueue(chunk.value);
          return;
        }
        const { content, terminal } = stream.end();
        assistant = content;
        references = terminal.references_read ?? [];
        if (truncated) {
          const { done, done_reason, eval_count, prompt_eval_count } = terminal;
          const metadata = { done, done_reason, eval_count, prompt_eval_count };
          captured += JSON.stringify(metadata) + "\n";
        }
        const failure = replyFailure(terminal);
        await save(failure ? "failed" : "completed", failure);
        if (!cancelled) controller.close();
      } catch (cause) {
        if (cancelled) return;
        const reason = cause instanceof Error ? cause.message : "응답 스트림이 중단되었습니다.";
        await reader.cancel().catch(() => {});
        await save(signal.aborted ? "cancelled" : "failed", reason).catch(console.error);
        if (!cancelled) {
          controller.enqueue(new TextEncoder().encode("\n" + JSON.stringify({ error: reason }) + "\n"));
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
