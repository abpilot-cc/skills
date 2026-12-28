type Profile = { id: string; name?: string; nickname?: string | null; email?: string | null };
type Session = { user: Profile | null; ready: boolean; open: boolean };
export type DeviceLogin = {
  platform?: string;
  getLoginUser(): Promise<Profile | null>;
  login(): Promise<Profile | null>;
};
type BridgeWindow = Window & { ABPILOT?: DeviceLogin };

export async function discoverLogin(local?: { session(): Promise<Session>; open(): Promise<void> }): Promise<DeviceLogin | null> {
  // A skill iframe shares its shell's origin. Native injects into the outer
  // WebView; the shell also installs a Desktop bridge on gateway pages.
  for (const frame of [window, window.parent]) {
    try {
      const bridge = (frame as BridgeWindow).ABPILOT;
      if (typeof bridge?.login === "function" && typeof bridge.getLoginUser === "function") return bridge;
    } catch { /* cross-origin embedding */ }
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) return null;
  const root = new URL("auth/", `${location.origin}/`);
  const session = local?.session ?? (async () => {
    const response = await fetch(new URL("session", root), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000) });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("No Desktop gateway.");
    const data = await response.json();
    if (data.desktop !== true) throw new Error("No Desktop gateway.");
    return data as Session;
  });
  try { await session(); } catch (error) { if (local) throw error; return null; }
  const wait = () => new Promise(resolve => setTimeout(resolve, 750));
  const ready = async () => {
    const deadline = Date.now() + 45000;
    let value = await session();
    while (!value.ready && Date.now() < deadline) { await wait(); value = await session(); }
    if (!value.ready) throw new Error("Desktop is still restoring sign-in.");
    return value;
  };
  return {
    platform: "desktop",
    getLoginUser: async () => (await ready()).user,
    async login() {
      const before = await ready();
      if (before.user) return before.user;
      if (local) await local.open();
      else {
        const response = await fetch(new URL("login", root), {
          method: "POST", headers: { "X-ABPilot-Client": "cli-ui" }, redirect: "error", signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("Cannot open Desktop sign-in.");
      }
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        await wait();
        const value = await session();
        if (value.ready && value.user) return value.user;
        if (!value.open) return null;
      }
      throw new Error("Desktop sign-in timed out. Try again.");
    },
  };
}
