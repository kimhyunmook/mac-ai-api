import { sessionBackend } from "../sessions/store";

export async function GET() {
  try {
    const response = await sessionBackend("/api/model-runtimes");
    return new Response(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "로컬 엔진 목록을 불러올 수 없습니다." }, { status: 503 });
  }
}
