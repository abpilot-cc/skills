import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";

import { api, errorMessage } from "./lib/api";
import type { AccountState } from "./lib/types";
import AccountPage from "./pages/AccountPage";
import LoginPage from "./pages/LoginPage";
import { discoverLogin, type DeviceLogin } from "./lib/device-login";

export default function App() {
  const navigate = useNavigate();
  const [device, setDevice] = useState<DeviceLogin | null | undefined>(undefined);
  const [profile, setProfile] = useState<Awaited<ReturnType<DeviceLogin["getLoginUser"]>>>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const next = await api<AccountState>("state");
      setState(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void reload().finally(() => setLoading(false));
    // The host owns the account sidebar; re-read on focus and periodically so
    // a token expiry or a sign-out elsewhere is reflected here too.
    const onFocus = () => void reload();
    const timer = window.setInterval(() => void reload(), 60_000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [reload]);

  const localDesktop = state?.localDesktopLogin;
  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const bridge = await discoverLogin(localDesktop ? {
          session: () => api("login/desktop"),
          open: () => api("login/desktop", { method: "POST", body: "{}" }),
        } : undefined);
        const user = await bridge?.getLoginUser();
        if (active) { setDevice(bridge); setProfile(user ?? null); }
      } catch (err) {
        if (active) { setDevice(undefined); setError(errorMessage(err)); }
      }
    };
    void sync();
    const onChange = () => { void sync(); void reload(); };
    window.addEventListener("focus", onChange);
    window.addEventListener("abpilot:user", onChange);
    let parent: Window | null = null;
    try {
      if (window.parent !== window) {
        window.parent.addEventListener("abpilot:user", onChange);
        parent = window.parent;
      }
    } catch { /* cross-origin parent */ }
    return () => {
      active = false;
      window.removeEventListener("focus", onChange);
      window.removeEventListener("abpilot:user", onChange);
      parent?.removeEventListener("abpilot:user", onChange);
    };
  }, [localDesktop, reload]);

  async function deviceSignIn() {
    if (!device || signingIn) return;
    setSigningIn(true);
    setError(null);
    try {
      const user = await device.login();
      setProfile(user);
      if (user) { await reload(); navigate("/", { replace: true }); }
      setNotice(user ? "Signed in on this device." : "Sign-in cancelled.");
    } catch (err) { setError(errorMessage(err)); }
    finally { setSigningIn(false); }
  }

  if (!state && !device) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-slate-50 px-6 text-center text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {loading && !error ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading account…</p>
        ) : (
          <>
            <h1 className="text-lg font-semibold">Account is unavailable</h1>
            <p className="max-w-md text-sm text-slate-500 dark:text-slate-400">
              {error ?? "The host did not return the login skill state."}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void reload().finally(() => setLoading(false));
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-sky-600 px-4 text-sm font-medium text-white hover:bg-sky-700 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
            >
              Try again
            </button>
          </>
        )}
      </main>
    );
  }

  if (!state || device === undefined || (device && (!profile || !state.signedIn)) || (!device && state.desktopManaged && !state.signedIn)) {
    const host = device?.platform === "desktop" ? "ABPilot Desktop" : "the ABPilot app";
    return (
      <main className="min-h-dvh space-y-4 bg-slate-50 p-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <h1 className="text-xl font-semibold">Device account</h1>
        <p role="status">{error ?? (device === undefined ? "Checking device sign-in…" :
          profile ? `Signed in as ${profile.nickname || profile.email || profile.name || profile.id}. The workspace host is signed out.` :
          !device ? "Open this workspace in ABPilot to sign in." : notice ?? `Continue in ${host} to sign in on this device.`)}</p>
        {device && !profile && <button type="button" disabled={signingIn} onClick={() => void deviceSignIn()}
          className="min-h-11 rounded-lg bg-sky-600 px-4 text-white disabled:opacity-60">
          {signingIn ? "Waiting for sign-in…" : `Sign in with ${host}`}
        </button>}
      </main>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          <AccountPage
            state={state}
            devicePlatform={device ? device.platform || "app" : undefined}
            notice={notice ?? error}
            onNotice={setNotice}
            onReload={reload}
            onState={setState}
          />
        }
      />
      <Route
        path="/login"
        element={
          device && profile ? <Navigate to="/" replace /> : <LoginPage
            state={state}
            onReload={reload}
            onNotice={setNotice}
          />
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
