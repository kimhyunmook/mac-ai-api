"use client";

import { useEffect } from "react";

export function SessionWatch() {
  useEffect(() => {
    if (location.pathname === "/login") return;
    const login = () => location.replace("/login");
    function storage(event: StorageEvent) {
      if (event.key === "mac-ai-logout") login();
    }
    async function verify() {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/auth", { cache: "no-store" });
        if (response.status === 401) login();
      } catch { /* An offline server may be restarting. */ }
    }
    const timer = window.setInterval(verify, 60000);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", verify);
    document.addEventListener("visibilitychange", verify);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", verify);
      document.removeEventListener("visibilitychange", verify);
    };
  }, []);
  return null;
}
