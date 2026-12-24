"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon, Ribbon } from "../components/studio";
import styles from "./css/login.module.css";

export function LoginForm({ canRegister }: { canRegister: boolean | null }) {
  const registering = useSearchParams().get("mode") === "signup";
  const setup = canRegister === true && registering;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username")).trim();
    const password = String(form.get("password"));
    if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(username)) return setError("아이디는 문자, 숫자, 점, 밑줄, 하이픈으로 3~40자까지 입력하세요.");
    if (!password.trim() || [...password].length < 12 || [...password].length > 128) return setError("비밀번호를 12~128자로 입력하세요.");
    if (setup && password !== form.get("confirm")) return setError("비밀번호가 일치하지 않습니다.");
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: setup ? "setup" : "login", username, password }),
      });
      if (res.ok) return window.location.replace("/");
      if (res.status === 409 && !setup && canRegister) {
        setError("아직 등록된 계정이 없습니다. 회원가입을 선택하세요.");
        setBusy(false);
        return;
      }
      if (res.status === 409) return window.location.reload();
      setError(res.status === 401 ? "아이디 또는 비밀번호를 확인하세요." :
        res.status === 429 ? "잠시 후 다시 시도하세요. 1분에 5번까지 시도할 수 있습니다." : "로그인 서버에 연결할 수 없습니다.");
    } catch { setError("서버 연결을 확인하고 다시 시도하세요."); }
    setBusy(false);
  }

  return <main className={styles.screen}>
    <section className={styles.panel} aria-labelledby="login-title">
      <div className="studio-brand"><span><Icon name="studio" size={23} /></span>Mac AI</div>
      <Ribbon />
      <h1 id="login-title">{setup ? "회원가입" : "로그인"}</h1>
      {canRegister === null ? <>
        <p>로그인 서버에 연결할 수 없습니다.</p>
        <button onClick={() => location.reload()}>다시 시도</button>
      </> : <>
        <p>{setup ? "이 Mac의 기존 대화와 프로젝트를 관리할 계정입니다." : "Mac AI를 계속하려면 로그인하세요."}</p>
        <form key={setup ? "setup" : "login"} onSubmit={submit}>
          <label>아이디<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            placeholder={setup ? "문자와 숫자 등 3~40자" : "아이디 입력"} required maxLength={80} /></label>
          <label>비밀번호<input type="password" name="password" required placeholder={setup ? "12자 이상" : "비밀번호 입력"}
            autoComplete={setup ? "new-password" : "current-password"} /></label>
          {setup && <label>비밀번호 확인<input type="password" name="confirm" required autoComplete="new-password" /></label>}
          {error && <span role="alert">{error}</span>}
          <button disabled={busy}>{busy ? "확인 중…" : setup ? "계정 만들고 시작하기" : "로그인"}</button>
        </form>
        {canRegister && <Link className={styles.switchMode} href={setup ? "/login" : "/login?mode=signup"}
          aria-disabled={busy} onClick={event => busy ? event.preventDefault() : setError("")}>
          {setup ? "로그인으로 돌아가기" : "회원가입"}
        </Link>}
      </>}
    </section>
  </main>;
}
