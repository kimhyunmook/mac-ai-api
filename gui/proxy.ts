import { NextRequest, NextResponse } from "next/server";
import { sessionCookie, signedIn } from "./app/lib/auth";

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(request.headers.get("host") ?? "")) {
    return new NextResponse(null, { status: 403 });
  }
  if (path === "/api/auth" && request.method === "POST") return NextResponse.next();
  const api = path === "/api" || path.startsWith("/api/");
  let valid = false;
  try {
    valid = await signedIn(request.cookies.get(sessionCookie)?.value);
  } catch {
    if (api) return NextResponse.json({ error: "인증 서버 연결 실패" }, { status: 503 });
  }
  if (!valid && api) return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  if (valid === (path === "/login")) {
    return new NextResponse(null, { status: 307, headers: { Location: new URL(valid ? "/" : "/login", "http://" + request.headers.get("host")).href, "Cache-Control": "no-store" } });
  }
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/((?!_next/static/|_next/image/|_next/webpack-hmr|favicon.ico).*)"] };
