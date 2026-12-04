import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import CopyButton from "../components/CopyButton";
import StatusBar from "../components/StatusBar";
import PermissionsPage from "./PermissionsPage";
import { api, errorMessage } from "../lib/api";
import type {
  AccountEndpoint,
  AccountState,
  EndpointDeleted,
  EndpointList,
  WorkspaceList,
} from "../lib/types";

type TabID = "account" | "endpoints" | "workspaces" | "permissions";

const TABS: Array<{ id: TabID; label: string }> = [
  { id: "account", label: "Account" },
  { id: "endpoints", label: "Endpoints" },
  { id: "workspaces", label: "Workspaces" },
  { id: "permissions", label: "Permissions" },
];

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function initial(state: AccountState) {
  const source = state.user?.email ?? state.user?.user_id ?? "?";
  return source.slice(0, 1).toUpperCase();
}

function shortEndpoint(value: string) {
  return value.length > 16 ? `${value.slice(0, 12)}…` : value;
}

// A workspace opens in a new window. Inside the mobile app the bridge opens a
// stacked WebView instead, so use it when present.
function openWorkspace(url: string | null) {
  if (!url) return;
  const bridge = (window as unknown as { ABPILOT?: { open?: (target: string) => void } })
    .ABPILOT;
  if (bridge && typeof bridge.open === "function") {
    bridge.open(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function Card({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      {description && (
        <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {description}
        </p>
      )}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "muted";
  children: ReactNode;
}) {
  const tones = {
    ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
    warn: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
    muted: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

export default function AccountPage({
  state,
  devicePlatform,
  notice,
  onNotice,
  onReload,
}: {
  state: AccountState;
  devicePlatform?: string;
  notice: string | null;
  onNotice: (message: string | null) => void;
  onReload: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<TabID>("account");
  const [busy, setBusy] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<AccountEndpoint[] | null>(null);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [endpointsLoading, setEndpointsLoading] = useState(false);
  const [endpointBusy, setEndpointBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceList | null>(null);
  const [workspacesError, setWorkspacesError] = useState<string | null>(null);
  const [workspacesLoading, setWorkspacesLoading] = useState(false);

  const loadWorkspaces = useCallback(async () => {
    if (!state.signedIn) {
      setWorkspaces(null);
      setWorkspacesError(null);
      return;
    }
    setWorkspacesLoading(true);
    try {
      const result = await api<WorkspaceList>("workspaces");
      setWorkspaces(result);
      setWorkspacesError(null);
    } catch (err) {
      setWorkspacesError(errorMessage(err));
    } finally {
      setWorkspacesLoading(false);
    }
  }, [state.signedIn]);

  const loadEndpoints = useCallback(async () => {
    if (!state.signedIn) {
      setEndpoints([]);
      setEndpointError(null);
      return;
    }
    setEndpointsLoading(true);
    try {
      const result = await api<EndpointList>("endpoints");
      setEndpoints(result.endpoints);
      setEndpointError(null);
    } catch (err) {
      setEndpointError(errorMessage(err));
    } finally {
      setEndpointsLoading(false);
    }
  }, [state.signedIn]);

  // The endpoint list is only loaded for the tab that shows it.
  useEffect(() => {
    if (tab !== "endpoints") return;
    void loadEndpoints();
  }, [tab, loadEndpoints]);

  // A failed list is usually a workspace service that just restarted; retry
  // when the user comes back to the page instead of leaving a stale error.
  useEffect(() => {
    if (tab !== "endpoints" || !endpointError) return;
    const onFocus = () => void loadEndpoints();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [tab, endpointError, loadEndpoints]);

  // Workspaces are fetched only for their tab: each refresh dials every device.
  useEffect(() => {
    if (tab !== "workspaces") return;
    void loadWorkspaces();
  }, [tab, loadWorkspaces]);

  useEffect(() => {
    if (tab !== "workspaces" || !workspacesError) return;
    const onFocus = () => void loadWorkspaces();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [tab, workspacesError, loadWorkspaces]);

  async function refresh() {
    setBusy("refresh");
    try {
      await api("refresh", { method: "POST" });
      await onReload();
      onNotice("Session checked.");
    } catch (err) {
      onNotice(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function registerEndpoint() {
    setBusy("register");
    try {
      await api("endpoints", { method: "POST" });
      await onReload();
      await loadEndpoints();
      onNotice("This endpoint is registered to your account.");
    } catch (err) {
      onNotice(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function removeEndpoint(name: string) {
    setEndpointBusy(true);
    setConfirmDelete(null);
    try {
      const result = await api<EndpointDeleted>(`endpoints/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      await onReload();
      await loadEndpoints();
      onNotice(
        result.deleted
          ? result.local
            ? "This endpoint was removed from your account. Register it again to stay reachable."
            : "Endpoint removed from your account."
          : "That endpoint was already gone."
      );
    } catch (err) {
      setEndpointError(errorMessage(err));
    } finally {
      setEndpointBusy(false);
    }
  }

  async function signOut() {
    setBusy("signout");
    try {
      const result = await api<AccountState>("logout", { method: "POST" });
      await onReload();
      onNotice(result.message ?? "Signed out. This endpoint was removed from the account.");
    } catch (err) {
      onNotice(errorMessage(err));
      await onReload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex w-full flex-1 flex-col gap-4 px-4 py-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {state.signedIn && (
          <div
            role="tablist"
            aria-label="Account sections"
            className="grid w-full grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
          >
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`panel-${item.id}`}
                  onClick={() => setTab(item.id)}
                  className={`min-h-11 flex-1 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                    active
                      ? "bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => onNotice(null)}
              className="min-h-11 min-w-11 shrink-0 rounded-lg text-sky-700 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-900"
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}

        {!state.signedIn ? (
          <Card
            title="Signed out"
            description="Sign in with an email address to register this endpoint. Once signed in, your other endpoints can open this workspace without a separate external-access policy."
          >
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navigate("/login")}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-sky-600 px-4 text-sm font-medium text-white transition-colors hover:bg-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 active:bg-sky-800"
              >
                Sign in with email
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                One-time code by email. No password is stored.
              </span>
            </div>
          </Card>
        ) : tab === "permissions" ? (
          <PermissionsPage />
        ) : tab === "account" ? (
          <div role="tabpanel" id="panel-account" aria-labelledby="tab-account">
            <Card
              title={devicePlatform && !state.localDesktopLogin ? "Workspace account" : "Account"}
              description={state.error ?? "The stored session is validated against the auth service."}
            >
              <div className="flex items-start gap-3">
                <div
                  aria-hidden
                  className="flex size-12 shrink-0 items-center justify-center rounded-full bg-sky-600 text-lg font-semibold text-white"
                >
                  {initial(state)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-medium">{state.user?.email ?? state.name}</p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">User ID</p>
                  <p className="break-all font-mono text-xs text-slate-600 dark:text-slate-300">
                    {state.user?.user_id ?? "—"}
                  </p>
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Session expires {formatDate(state.expiresAt)}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void refresh()}
                  disabled={busy !== null}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {busy === "refresh" ? "Checking…" : "Refresh"}
                </button>
                {devicePlatform && !state.localDesktopLogin ? (
                  <p className="text-sm text-slate-500">Manage device sign-in in {devicePlatform === "desktop" ? "the ABPilot Desktop menu" : "the ABPilot app settings"}.</p>
                ) : <button
                   type="button"
                   onClick={() => void signOut()}
                  disabled={busy !== null}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-rose-300 bg-white px-3 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-60 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950"
                >
                  {busy === "signout" ? "Signing out…" : "Sign out"}
                </button>}
              </div>
            </Card>
          </div>
        ) : tab === "endpoints" ? (
          <div role="tabpanel" id="panel-endpoints" aria-labelledby="tab-endpoints">
            <Card
              title="Your endpoints"
              description="Devices and workspaces registered to this account. Removing an endpoint stops it from being recognized as you."
            >
              {!state.endpoint.registered && state.endpoint.local && (
                <div className="mb-4 rounded-lg bg-amber-50 px-3 py-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  <p className="font-medium">This endpoint is not registered.</p>
                  <p className="mt-1 break-all font-mono text-[11px] text-amber-800 dark:text-amber-300">
                    {state.endpoint.local}
                  </p>
                  {state.endpoint.error && <p className="mt-1">{state.endpoint.error}</p>}
                  <button
                    type="button"
                    onClick={() => void registerEndpoint()}
                    disabled={busy !== null}
                    className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-700 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
                  >
                    {busy === "register" ? "Registering…" : "Register this endpoint"}
                  </button>
                </div>
              )}

              {endpoints === null ? (
                endpointError ? null : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Loading endpoints…
                  </p>
                )
              ) : endpoints.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No other endpoints are registered to this account yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {endpoints.map((item) => (
                    <li
                      key={item.endpoint}
                      className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="min-w-0 break-all rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {item.endpoint}
                        </code>
                        <CopyButton value={item.endpoint} />
                        {item.current && <Badge tone="ok">This device</Badge>}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Added {formatDate(item.created_at)}
                        </span>
                        {confirmDelete === item.endpoint ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void removeEndpoint(item.endpoint)}
                              disabled={endpointsLoading || endpointBusy}
                              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-rose-600 px-3 text-sm font-medium text-white transition-colors hover:bg-rose-700 disabled:opacity-60 dark:bg-rose-500 dark:text-slate-950 dark:hover:bg-rose-400"
                            >
                              {endpointBusy ? "Removing…" : "Confirm delete"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(null)}
                              disabled={endpointBusy}
                              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(item.endpoint)}
                            disabled={endpointsLoading || endpointBusy}
                            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-rose-300 bg-white px-3 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-60 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                      {confirmDelete === item.endpoint && (
                        <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                          {item.current
                            ? "This is the endpoint this workspace uses. Deleting it stops your other devices from opening this workspace until you register it again."
                            : "That device will need to sign in again before it can be recognized as you."}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {endpointError && (
                <p role="alert" className="mt-3 text-xs text-rose-600 dark:text-rose-400">
                  {endpointError}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadEndpoints()}
                  disabled={endpointsLoading || endpointBusy}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {endpointsLoading ? "Refreshing…" : "Refresh list"}
                </button>
              </div>
            </Card>
          </div>
        ) : (
          <div role="tabpanel" id="panel-workspaces" aria-labelledby="tab-workspaces">
            <Card
              title="Your workspaces"
              description="Workspaces live on each device. This list joins every endpoint registered to this account with the workspaces it advertises; a sleeping device shows as offline."
            >
              {workspaces?.warning && (
                <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  {workspaces.warning}
                </p>
              )}

              {workspacesError && (
                <p role="alert" className="mb-3 text-xs text-rose-600 dark:text-rose-400">
                  {workspacesError}
                </p>
              )}

              {workspacesLoading && !workspaces ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Looking up your devices…
                </p>
              ) : !workspaces || workspaces.devices.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No endpoints are registered to this account yet.
                </p>
              ) : (
                <ul className="space-y-3">
                  {workspaces.devices.map((device) => (
                    <li
                      key={device.endpoint}
                      className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          title={device.endpoint}
                          className="min-w-0 break-all rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {shortEndpoint(device.endpoint)}
                        </code>
                        <CopyButton value={device.endpoint} />
                        {device.current && <Badge tone="ok">This device</Badge>}
                        <Badge tone={device.online ? "ok" : "muted"}>
                          {device.online ? "Online" : "Offline"}
                        </Badge>
                      </div>

                      {device.error && (
                        <p className="mt-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                          {device.error}
                        </p>
                      )}

                      {device.workspaces.length === 0 ? (
                        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                          {device.online
                            ? "This device has no workspaces."
                            : "Start this device to see its workspaces."}
                        </p>
                      ) : (
                        <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                          {device.workspaces.map((workspace) => (
                            <li
                              key={workspace.workhash}
                              className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {workspace.title}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {workspace.workhash}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <CopyButton value={workspace.deepLink} />
                                <button
                                  type="button"
                                  onClick={() => openWorkspace(workspace.url)}
                                  disabled={!workspace.url}
                                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                  Open
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadWorkspaces()}
                  disabled={workspacesLoading}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {workspacesLoading ? "Refreshing…" : "Refresh workspaces"}
                </button>
              </div>
            </Card>
          </div>
        )}
      </div>

      <StatusBar>
        {state.signedIn
          ? `Signed in as ${state.user?.email ?? state.user?.user_id ?? state.name} · endpoint ${
              state.endpoint.registered ? "registered" : "not registered"
            }`
          : "Signed out · sign in to register this endpoint"}
      </StatusBar>
    </main>
  );
}
