import { backendUrl } from "../../lib/registry";

export async function sessionBackend(path: string, init?: RequestInit) {
  const key = process.env.AI_API_KEY;
  if (!key) return Response.json({ error: "API 키 설정이 필요합니다." }, { status: 503 });
  return fetch(backendUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json",
      Accept: new Headers(init?.headers).get("accept") ?? "*/*" },
    cache: "no-store",
    redirect: "error",
    signal: init?.signal ?? AbortSignal.timeout(8000),
  });
}

export async function forwardSessions(path: string, init?: RequestInit) {
  try {
    const response = await sessionBackend(path, init);
    return new Response(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "세션 저장소에 연결할 수 없습니다." }, { status: 502 });
  }
}
