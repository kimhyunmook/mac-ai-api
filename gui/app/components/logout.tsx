"use client";

import { useState } from "react";

export function Logout() {
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      const res = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }) });
      if (!res.ok) throw new Error();
      try { localStorage.setItem("mac-ai-logout", String(Date.now())); } catch { /* Storage may be disabled. */ }
      window.location.replace("/login");
    } catch {
      setBusy(false);
      window.alert("로그아웃하지 못했습니다. 서버 연결을 확인하고 다시 시도하세요.");
    }
  }
  return <button type="button" className="dashboard-link" style={{ backgroundColor: "transparent" }}
    disabled={busy} onClick={logout}>{busy ? "로그아웃 중…" : "로그아웃"}</button>;
}
