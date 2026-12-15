import { forwardSessions } from "./store";

export function GET(request: Request) {
  const dir = new URL(request.url).searchParams.get("dir");
  return forwardSessions(dir === null ? "/api/sessions" : `/api/sessions?dir=${encodeURIComponent(dir)}`);
}

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "같은 사이트에서 요청해 주세요." }, { status: 403 });
  }
  const body = await request.text();
  if (Buffer.byteLength(body) > 8192) return Response.json({ error: "프로젝트 경로가 너무 깁니다." }, { status: 413 });
  return forwardSessions("/api/sessions", { method: "POST", body: body || JSON.stringify({ dir: null }) });
}
