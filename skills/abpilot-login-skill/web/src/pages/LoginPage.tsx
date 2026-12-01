import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Navigate } from "react-router-dom";

import StatusBar from "../components/StatusBar";
import { api, errorMessage } from "../lib/api";
import type { AccountState } from "../lib/types";

export default function LoginPage({
  state,
  onReload,
  onNotice,
}: {
  state: AccountState;
  onReload: () => Promise<void>;
  onNotice: (message: string | null) => void;
}) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(state.user?.email ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  if (state.signedIn) return <Navigate to="/" replace />;

  async function requestCode(address: string) {
    const result = await api<{ email?: string }>("login/request-code", {
      method: "POST",
      body: JSON.stringify({ email: address }),
    });
    const resolved = result.email ?? address;
    setEmail(resolved);
    setStep("code");
    setCooldown(30);
    setError(null);
    setNotice(`If ${resolved} can sign in, a 6-digit code is on its way.`);
  }

  async function sendCode(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    setBusy(true);
    setError(null);
    try {
      await requestCode(address);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (cooldown > 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestCode(email);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<AccountState>("login/verify", {
        method: "POST",
        body: JSON.stringify({ email, code }),
      });
      onNotice(result.warning ?? "Signed in.");
      await onReload();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex w-full flex-1 flex-col gap-4 px-4 py-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div>
          <h1 className="text-xl font-semibold">Sign in to Account</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Use an email address. We will send a one-time code; there is no password.
          </p>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {notice && (
            <p
              role="status"
              className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-900 dark:bg-sky-950 dark:text-sky-200"
            >
              {notice}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-800 dark:bg-rose-950 dark:text-rose-200"
            >
              {error}
            </p>
          )}

          {step === "email" ? (
            <form onSubmit={(event) => void sendCode(event)} className="space-y-4">
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-sky-900"
                />
              </label>
              <button
                type="submit"
                disabled={busy || !email.trim()}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-sky-600 px-4 text-sm font-medium text-white transition-colors hover:bg-sky-700 disabled:opacity-60 sm:w-auto dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
              >
                {busy ? "Sending…" : "Send code"}
              </button>
            </form>
          ) : (
            <form onSubmit={(event) => void verify(event)} className="space-y-4">
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                Signing in as <span className="font-medium">{email}</span>
              </div>
              <label className="block">
                <span className="text-xs text-slate-500 dark:text-slate-400">6-digit code</span>
                <input
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\s+/g, ""))}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  autoFocus
                  required
                  className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-base tracking-[0.2em] text-slate-900 outline-none placeholder:tracking-normal placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-sky-900"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busy || !code.trim()}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-sky-600 px-4 text-sm font-medium text-white transition-colors hover:bg-sky-700 disabled:opacity-60 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
                >
                  {busy ? "Signing in…" : "Sign in"}
                </button>
                <button
                  type="button"
                  onClick={() => void resend()}
                  disabled={busy || cooldown > 0}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setCode("");
                    setError(null);
                    setNotice(null);
                  }}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Use another email
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      <StatusBar>
        {step === "email" ? "Email sign-in · no password" : `Code sent to ${email}`}
      </StatusBar>
    </main>
  );
}
