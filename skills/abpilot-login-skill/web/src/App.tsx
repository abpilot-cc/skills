import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { api, errorMessage } from "./lib/api";
import type { AccountState } from "./lib/types";
import AccountPage from "./pages/AccountPage";
import LoginPage from "./pages/LoginPage";

export default function App() {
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

  if (!state) {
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

  return (
    <Routes>
      <Route
        path="/"
        element={
          <AccountPage
            state={state}
            notice={notice ?? error}
            onNotice={setNotice}
            onReload={reload}
          />
        }
      />
      <Route
        path="/login"
        element={
          <LoginPage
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
