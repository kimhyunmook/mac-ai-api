import { forwardSessions } from "../../sessions/store";
import { change } from "../database/change";

export function GET(request: Request) {
  const host = request.headers.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "로컬 대시보드에서만 조회할 수 있습니다." }, { status: 403 });
  }
  const id = new URL(request.url).searchParams.get("id");
  if (id !== null && !/^[1-9]\d{0,18}$/.test(id)) return Response.json({ error: "잘못된 문서 번호입니다." }, { status: 400 });
  return forwardSessions("/api/admin/knowledge" + (id ? "?id=" + id : ""));
}

function save(request: Request) { return change(request, "knowledge"); }
export { save as POST, save as PUT, save as DELETE };
