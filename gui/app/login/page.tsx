import { sessionBackend } from "../api/sessions/store";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "로그인 | Mac AI" };

export default async function LoginPage() {
  let setup: boolean | null = null;
  try {
    const response = await sessionBackend("/api/auth/status");
    if (response.ok) setup = (await response.json()).setup;
  } catch { /* A retry stays available during startup. */ }
  return <LoginForm canRegister={setup} />;
}
