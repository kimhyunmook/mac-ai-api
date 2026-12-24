import { forwardSessions } from "../../sessions/store";

export async function change(request: Request, resource: "records" | "tables" | "knowledge") {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
      (origin !== `http://${host}` && origin !== `https://${host}`) ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "로컬 대시보드에서만 변경할 수 있습니다." }, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "JSON 요청이 필요합니다." }, { status: 415 });
  }
  const body = await request.text();
  if (Buffer.byteLength(body) > (resource === "knowledge" ? 1024 * 1024 : resource === "records" ? 512 * 1024 : 32768)) {
    return Response.json({ error: "요청 데이터가 너무 큽니다." }, { status: 413 });
  }
  return forwardSessions(resource === "knowledge" ? "/api/admin/knowledge" : "/api/admin/database/" + resource, { method: request.method, body });
}
