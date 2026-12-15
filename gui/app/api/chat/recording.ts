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

type Frame = {
  message?: { content?: string };
  done?: boolean;
  error?: string;
  references_read?: string[];
};

const MAX_CAPTURE_BYTES = 384 * 1024;

export function recordStream(
  upstream: Response,
  signal: AbortSignal,
  finish: (result: Finish) => Promise<void>,
) {
  const reader = upstream.body!.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let captured = "";
  let capturedBytes = 0;
  let truncated = false;
  let assistant = "";
  let references: string[] = [];
  let done = false;
  let failure: string | undefined;

  function frame(line: string) {
    if (!line.trim()) return;
    const data: Frame = JSON.parse(line);
    if (data.error) failure = data.error;
    if (data.message?.content) assistant += data.message.content;
    if (data.done) {
      done = true;
      references = data.references_read ?? [];
    }
  }

  function capture(text: string) {
    if (truncated) return;
    capturedBytes += Buffer.byteLength(text);
    if (capturedBytes > MAX_CAPTURE_BYTES) {
      truncated = true;
      return;
    }
    captured += text;
    const lines = (pending + text).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) frame(line);
  }

  function save(status: Outcome, reason?: string) {
    return finish({
      status,
      http_status: upstream.status,
      content_type: upstream.headers.get("content-type"),
      response_body: captured,
      failure: reason,
      assistant: status === "completed" ? assistant : undefined,
      references,
    });
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (!chunk.done) {
          capture(decoder.decode(chunk.value, { stream: true }));
          controller.enqueue(chunk.value);
          return;
        }
        capture(decoder.decode());
        if (!truncated) frame(pending);
        const reason = truncated ? "응답 기록이 384 KiB를 초과했습니다."
          : failure || (!done || !assistant.trim() ? "완료된 답변을 받지 못했습니다." : undefined);
        await save(reason ? "failed" : "completed", reason);
        if (reason) controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: reason }) + "\n"));
        controller.close();
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : "응답 스트림이 중단되었습니다.";
        await reader.cancel().catch(() => {});
        await save(signal.aborted ? "cancelled" : "failed", reason).catch(console.error);
        controller.error(cause);
      }
    },
    async cancel() {
      await reader.cancel().catch(() => {});
      await save("cancelled", "사용자가 요청을 취소했습니다.").catch(console.error);
    },
  });
}
