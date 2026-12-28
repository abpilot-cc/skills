import { useEffect, useState } from "react";
import type { ComponentProps } from "react";
import { api, errorMessage } from "../lib/api";
import type { AccountState } from "../lib/types";

type Level = "none" | "read" | "write";
type Grants = Record<string, Level>;
type Snapshot = {
  owner: string;
  roles: Record<string, Grants>;
  users: Record<string, { nickname?: string; email?: string; roles: string[] }>;
  skills: string[];
};
const control = "min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-base dark:border-slate-700 dark:bg-slate-900";
const button = `${control} text-sm font-medium disabled:opacity-50`;

function SelectField({ children, className = "", ...props }: ComponentProps<"select">) {
  return <span className="relative inline-flex max-w-full shrink-0">
    <select {...props} className={`${control} w-full appearance-none pr-10 ${className}`}>
      {children}
    </select>
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"
      className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-500 dark:text-slate-400">
      <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>;
}

export default function PermissionsPage() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState("anonymous");
  const [name, setName] = useState("");
  const [grants, setGrants] = useState<Grants>({});
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [cache, setCache] = useState<AccountState["cache"] | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);

  async function reload() {
    const [next, status] = await Promise.all([
      api<Snapshot>("permissions"),
      api<AccountState>("state").catch(() => null),
    ]);
    setData(next);
    setCache(status?.cache ?? null);
    return next;
  }
  useEffect(() => { void reload().catch((err) => setError(errorMessage(err))); }, []);
  useEffect(() => { setGrants(data?.roles[role] ?? {}); }, [data, role]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); await reload(); setNotice("Permissions saved."); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  async function clearCache() {
    setCacheBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ cleared: number }>("cache/clear", { method: "POST" });
      await reload();
      setNotice(
        result.cleared > 0
          ? `Cleared ${result.cleared} cached permission lookup${result.cleared === 1 ? "" : "s"}.`
          : "The permission cache was already empty."
      );
    } catch (err) { setError(errorMessage(err)); }
    finally { setCacheBusy(false); }
  }
  function rolePicker(value: string[], change: (roles: string[]) => void) {
    return <div className="flex flex-wrap gap-2">
      {Object.keys(data?.roles ?? {}).map((item) => <label key={item} className="flex min-h-11 items-center gap-2 px-2 text-sm">
        <input type="checkbox" checked={value.includes(item)} disabled={busy}
          onChange={(event) => change(event.target.checked ? [...value, item] : value.filter((v) => v !== item))} />
        {item}
      </label>)}
    </div>;
  }
  return <div role="tabpanel" id="panel-permissions" aria-labelledby="tab-permissions" className="flex min-w-0 flex-col gap-4">
    <p className="text-sm text-slate-500">Permissions apply to this workspace. The signed-in owner is always admin.
      Anonymous requires sign-in. Multiple roles use the highest grant. Only admins can use AI chat.</p>
    {error && <p role="alert" className="break-words text-sm text-rose-600">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-600">{notice}</p>}
    {!data ? <button className={button} onClick={() => void run(reload)} disabled={busy}>Reload permissions</button> : <>
      <section className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="text-sm font-semibold">Permission cache</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Endpoint-to-UID lookups are cached briefly to keep permission checks fast. Clear them to
          force the next request to ask the auth service again, for example after changing the
          account on another device.
        </p>
        <p className="mt-2 text-sm">
          {cache
            ? `${cache.entries} cached lookup${cache.entries === 1 ? "" : "s"}${
                cache.updatedAt ? ` · updated ${new Date(cache.updatedAt).toLocaleString()}` : ""
              }`
            : "Cache status unavailable."}
        </p>
        <button className={`${button} mt-2`} disabled={busy || cacheBusy} onClick={() => void clearCache()}>
          {cacheBusy ? "Clearing…" : "Clear permission cache"}
        </button>
      </section>
      <section className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Roles</h2>
        <div className="flex flex-wrap gap-2">
          <SelectField aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
            {Object.keys(data.roles).map((item) => <option key={item}>{item}</option>)}
          </SelectField>
          <input aria-label="New role name" className={`${control} min-w-0 flex-1`} value={name}
            placeholder="New role name" onChange={(e) => setName(e.target.value)} />
          <button className={button} disabled={busy || !name.trim() || Object.hasOwn(data.roles, name.trim())} onClick={() => void run(async () => {
            await api(`roles/${encodeURIComponent(name.trim())}`, { method: "PUT", body: JSON.stringify({ permissions: {} }) });
            setRole(name.trim()); setName("");
          })}>Create role</button>
        </div>
        {role === "admin" ? <p className="mt-3 text-sm">Full read/write access to all skill apps and AI chat.</p> :
          <div className="mt-3 flex flex-col gap-2">
            {[...new Set([...data.skills, ...Object.keys(grants)])].map((skill) =>
              <label key={skill} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-all">{skill}</span>
                <SelectField aria-label={`${skill} permission`} value={grants[skill] ?? "none"}
                  onChange={(e) => setGrants({ ...grants, [skill]: e.target.value as Level })}>
                  <option value="none">No access</option><option value="read">Read only</option><option value="write">Read / write</option>
                </SelectField>
              </label>)}
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy} onClick={() => void run(() =>
                api(`roles/${encodeURIComponent(role)}`, { method: "PUT", body: JSON.stringify({ permissions: grants }) }))}>Save permissions</button>
              {role !== "anonymous" && <button className={button} disabled={busy} onClick={() => {
                if (!window.confirm(`Delete role "${role}" and remove it from all users?`)) return;
                void run(async () => { await api(`roles/${encodeURIComponent(role)}`, { method: "DELETE" }); setRole("anonymous"); });
              }}>Delete role</button>}
            </div>
          </div>}
      </section>
      <section className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="text-sm font-semibold">Invite by email</h2>
        <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api("invitations", { method: "POST", body: JSON.stringify({ email, roles: selected }) });
            setEmail(""); setSelected([]);
          });
        }}>
          <input aria-label="Invitation email" className={`${control} w-full min-w-0`} type="email" required
            value={email} placeholder="friend@example.com" onChange={(e) => setEmail(e.target.value)} />
          {rolePicker(selected, setSelected)}
          <button className={button} disabled={busy}>Invite and assign roles</button>
        </form>
      </section>
      <section className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="text-sm font-semibold">Users</h2>
        <p className="mt-2 break-all text-sm">{data.owner} — admin (workspace owner)</p>
        {Object.entries(data.users).map(([uid, user]) => <div key={uid} className="mt-4">
          {user.nickname && <p className="break-all text-sm font-medium">{user.nickname}</p>}
          <p className="break-all text-sm">{user.email ?? uid}</p>
          {user.email && <p className="break-all text-xs text-slate-500">{uid}</p>}
          {rolePicker(user.roles, (roles) => void run(() =>
            api(`users/${encodeURIComponent(uid)}/roles`, { method: "PUT", body: JSON.stringify({ roles }) })))}
        </div>)}
      </section>
    </>}
  </div>;
}
