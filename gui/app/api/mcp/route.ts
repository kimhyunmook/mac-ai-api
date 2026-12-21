import { sessionBackend } from "../sessions/store";

const local = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

async function forward(request: Request) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  if (!local.test(host) || request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
    return Response.json({ error: "로컬 앱에서만 MCP를 관리할 수 있습니다." }, { status: 403 });
  }
  let body: string | undefined;
  if (request.method === "POST") {
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return Response.json({ error: "JSON 요청이 필요합니다." }, { status: 415 });
    }
    body = await request.text();
    if (Buffer.byteLength(body) > 8192) return Response.json({ error: "요청이 너무 큽니다." }, { status: 413 });
  }
  try {
    const response = await sessionBackend("/api/mcp", {
      method: request.method, body, signal: AbortSignal.any([request.signal, AbortSignal.timeout(16_000)]),
    });
    return new Response(response.body, { status: response.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Python MCP 서비스에 연결하지 못했습니다." }, { status: 502 });
  }
}
export { forward as GET, forward as POST };
