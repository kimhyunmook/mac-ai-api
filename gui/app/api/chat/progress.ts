import type { Activity } from "../../lib/activity";

export type Report = (activity: Activity) => Promise<void>;

// Open the browser stream before model lookup or session composition. Backpressure and
// cancellation propagate to the same request that owns the desktop ticket and turn.
export function withProgress(signal: AbortSignal, start: (signal: AbortSignal, report: Report) => Promise<Response>) {
  const channel = new TransformStream<Uint8Array, Uint8Array>();
  const writer = channel.writable.getWriter();
  const abort = new AbortController();
  const combined = AbortSignal.any([signal, abort.signal]);
  const encoder = new TextEncoder();
  const send = (frame: unknown) => writer.write(encoder.encode(JSON.stringify(frame) + "\n"));
  void writer.closed.catch(() => abort.abort());

  async function relay() {
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await start(combined, activity => send({ activity }));
      if (!response.ok || !response.body) {
        const error = await response.json().catch(() => null);
        await send({ error: error?.error || "요청을 처리하지 못했습니다.", status: response.status });
        return;
      }
      reader = response.body.getReader();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        await writer.write(chunk.value);
      }
    } catch {
      if (!combined.aborted) await send({ error: "응답 연결이 중단되었습니다." }).catch(() => {});
    } finally {
      await reader?.cancel().catch(() => {});
      await writer.close().catch(() => {});
    }
  }

  void relay();
  return new Response(channel.readable, { headers: {
    "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no",
  } });
}
