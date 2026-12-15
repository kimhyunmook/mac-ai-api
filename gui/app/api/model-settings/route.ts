import { sessionBackend } from "../sessions/store";

const path = "/api/model-settings";

async function forward(init?: RequestInit) {
  try {
    const response = await sessionBackend(path, init);
    return new Response(response.body, { status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "모델 설정을 불러올 수 없습니다." }, { status: 503 });
  }
}

export function GET() { return forward(); }

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "같은 사이트에서 요청해 주세요." }, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "JSON 요청이 필요합니다." }, { status: 415 });
  }
  const body = await request.text();
  if (Buffer.byteLength(body) > 1024) {
    return Response.json({ error: "모델 요청이 너무 큽니다." }, { status: 413 });
  }
  return forward({ method: "POST", body });
}
