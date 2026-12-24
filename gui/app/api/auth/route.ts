import { NextRequest, NextResponse } from "next/server";
import { sessionCookie } from "../../lib/auth";
import { sessionBackend } from "../sessions/store";

export async function POST(req: NextRequest) {
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
    (origin !== "http://" + host && origin !== "https://" + host) ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({}, { status: 403 });
  }
  const raw = await req.text();
  if (raw.length > 2048) return NextResponse.json({}, { status: 413 });
  let data;
  try { data = JSON.parse(raw); } catch { return NextResponse.json({}, { status: 400 }); }
  const action = data?.action;
  if (action !== "setup" && action !== "login" && action !== "logout") {
    return NextResponse.json({}, { status: 400 });
  }
  const logout = action === "logout";
  const token = req.cookies.get(sessionCookie)?.value;
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  const options = { httpOnly: true, sameSite: "strict", path: "/", secure: origin.startsWith("https:") } as const;
  try {
    if (logout && !token) return response;
    const upstream = await sessionBackend("/api/auth/" + action, {
      method: "POST", body: JSON.stringify(logout ? { token } : { username: data.username, password: data.password }),
    });
    if (!upstream.ok) return NextResponse.json({}, { status: upstream.status });
    if (logout) {
      response.cookies.set(sessionCookie, "", { ...options, maxAge: 0 });
    } else {
      const result = await upstream.json();
      if (!/^[a-f0-9]{64}$/.test(result.token)) throw new Error();
      response.cookies.set(sessionCookie, result.token, { ...options, expires: new Date(result.expiresAt) });
    }
    return response;
  } catch {
    return NextResponse.json({}, { status: 503 });
  }
}

// GET is protected by the same session check as every other GUI API.
export function GET() {
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
