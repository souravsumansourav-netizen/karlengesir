"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Mode = "signin" | "signup";

function safeNext(next: string | null): string | null {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

function AuthForm({ initialMode }: { initialMode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));

  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [nameState, setNameState] = useState<{ ok: boolean | null; msg: string | null }>({ ok: null, msg: null });
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Live username availability check
  useEffect(() => {
    if (mode !== "signup") return;
    const u = username.trim().toLowerCase();
    if (!u) {
      setNameState({ ok: null, msg: null });
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/auth/username?u=${encodeURIComponent(u)}`);
        const d = await r.json();
        setNameState({ ok: !!d.available, msg: d.available ? "Available" : d.reason });
      } catch {
        setNameState({ ok: null, msg: null });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [username, mode]);

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setInfo(null);
    window.history.replaceState(null, "", `/${m === "signin" ? "login" : "signup"}${window.location.search}`);
  };

  const goHome = async () => {
    // Full-access accounts land on the requested page or home; everyone else on Drive.
    let dest = next || "/drive";
    try {
      const me = await fetch("/api/drive/me").then((r) => r.json());
      if (!next && me.fullAccess) dest = "/";
    } catch {
      /* ignore */
    }
    router.replace(dest);
    router.refresh();
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    const supabase = createClient();

    try {
      if (mode === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) throw err;
        await goHome();
        return;
      }

      const u = username.trim().toLowerCase();
      if (nameState.ok === false) throw new Error(nameState.msg || "Choose another username.");
      if (password.length < 8) throw new Error("Password must be at least 8 characters.");

      const { data, error: err } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { username: u },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/drive`,
        },
      });
      if (err) throw err;

      if (data.session) {
        await goHome();
      } else {
        setInfo("Check your inbox to confirm your email, then sign in.");
        setMode("signin");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Something went wrong.";
      setError(msg === "Invalid login credentials" ? "Incorrect email or password." : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth__glow" aria-hidden="true" />
      <div className="auth__card">
        <div className="auth__logo" aria-hidden="true">⚡</div>
        <h1 className="auth__title">{mode === "signin" ? "Sign in" : "Create your account"}</h1>
        <p className="auth__sub">
          {mode === "signin" ? "Welcome back to FileShare." : "Get your own Drive with folders and share links."}
        </p>

        <div className="auth__seg" role="tablist" aria-label="Sign in or create account">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signin"}
            className={mode === "signin" ? "is-active" : ""}
            onClick={() => switchMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            className={mode === "signup" ? "is-active" : ""}
            onClick={() => switchMode("signup")}
          >
            Create account
          </button>
        </div>

        {error && <div className="auth__msg auth__msg--error" role="alert">{error}</div>}
        {info && <div className="auth__msg auth__msg--info" role="status">{info}</div>}

        <form className="auth__form" onSubmit={onSubmit}>
          {mode === "signup" && (
            <div className="form-group">
              <label htmlFor="username" className="form-label">Username</label>
              <input
                id="username"
                className="form-input"
                placeholder="e.g. sourav_s"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))}
                autoComplete="username"
                minLength={3}
                maxLength={30}
                required
              />
              {nameState.msg && (
                <span className={`auth__hint ${nameState.ok ? "is-ok" : "is-bad"}`}>{nameState.msg}</span>
              )}
            </div>
          )}

          <div className="form-group">
            <label htmlFor="email" className="form-label">Email</label>
            <input
              id="email"
              type="email"
              className="form-input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="password" className="form-label">Password</label>
            <input
              id="password"
              type="password"
              className="form-input"
              placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              required
            />
          </div>

          <button type="submit" className="btn btn--primary auth__submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
          </button>
        </form>

        <p className="auth__foot">
          {mode === "signin" ? (
            <>New here? <button type="button" className="link-text" onClick={() => switchMode("signup")}>Create an account</button></>
          ) : (
            <>Already have an account? <button type="button" className="link-text" onClick={() => switchMode("signin")}>Sign in</button></>
          )}
        </p>
        <p className="auth__legal">Got a share link? You can open it without an account.</p>
      </div>
    </div>
  );
}

export function AuthScreen({ initialMode }: { initialMode: Mode }) {
  return (
    <Suspense fallback={null}>
      <AuthForm initialMode={initialMode} />
    </Suspense>
  );
}
