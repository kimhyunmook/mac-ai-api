import { sessionBackend } from "../api/sessions/store";

export const sessionCookie = "mac_ai_session";

export async function signedIn(token?: string) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const response = await sessionBackend("/api/auth/verify", {
    method: "POST", body: JSON.stringify({ token }),
  });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error("Login service unavailable");
  return typeof (await response.json()).username === "string";
}
