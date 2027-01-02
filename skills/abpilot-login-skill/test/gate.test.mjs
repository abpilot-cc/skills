import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

import init from "../app/index.js";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "app");

function createStore() {
  const data = new Map();
  return {
    async get(key) {
      return data.has(key) ? data.get(key) : null;
    },
    async set(key, value) {
      data.set(key, value);
    },
    async delete(key) {
      return data.delete(key);
    },
  };
}

function createApp() {
  return {
    auth: {
      require() {},
      onLogout() {},
      setUser() {},
      clear() {},
    },
    use() {},
    get() {},
    post() {},
    put() {},
    delete() {},
    reg() {},
  };
}

test("the sign-in gate is registered and serves the gate page", async () => {
  let gate = null;
  let authorizer = null;
  let permissions = null;

  await init(createApp(), {
    appDir: APP_DIR,
    store: createStore(),
    gateway: { endpointId: () => "endpoint-local" },
    external: {
      status: () => null,
      authorize: (handler) => {
        authorizer = handler;
        return true;
      },
      permissions: (handler) => { permissions = handler; },
      gate: (handler) => {
        gate = handler;
        return true;
      },
    },
  });

  assert.equal(typeof authorizer, "function");
  assert.equal(typeof gate, "function");
  assert.equal(typeof permissions, "function");
  assert.equal((await permissions({ endpointId: "peer-endpoint", skillApp: "notes" })).permission, "none");

  // A signed-out host accepts nobody, so every external caller reaches the gate.
  assert.equal(await authorizer({ endpointId: "peer-endpoint" }), false);

  const headers = Object.create(null);
  let served = null;
  let sendOptions = null;
  const res = {
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
    },
    sendFile(path, options) {
      served = path;
      sendOptions = options;
    },
  };

  assert.equal(await gate({ path: "/" }, res), true);
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(served, join(APP_DIR, "gate.html"));
  // Workspace skills live under `.agents/`, so Express must not reject the
  // absolute file path as a private dotfile.
  assert.equal(sendOptions?.dotfiles, "allow");

  const html = await readFile(served, "utf8");
  // The page raises the app login through the WebView bridge, then reloads the
  // workspace, so the host's authorizer sees the newly registered endpoint.
  assert.match(html, /window\.ABPILOT/);
  assert.match(html, /bridge\.login\(\)/);
  assert.match(html, /location\.reload\(\)/);
  // A signed-out device gets an explicit button; the page must not open the
  // native login sheet by itself.
  assert.match(html, /function promptSignIn\(\)/);

  // An authenticated caller without a grant is a different state: the host
  // attaches its permission decision, and the gate serves the no-permission
  // page instead of prompting for sign-in again.
  let deniedPage = null;
  let deniedOptions = null;
  const deniedRes = {
    setHeader() {},
    sendFile(path, options) {
      deniedPage = path;
      deniedOptions = options;
    },
  };
  assert.equal(
    await gate(
      { path: "/", method: "GET", abpilotPermission: { uid: "guest", permission: "none" } },
      deniedRes
    ),
    true
  );
  assert.equal(deniedPage, join(APP_DIR, "denied.html"));
  assert.equal(deniedOptions?.dotfiles, "allow");
  const denied = await readFile(deniedPage, "utf8");
  assert.match(denied, /No permission to open this workspace/);
  assert.match(denied, /Switch account/);
  assert.doesNotMatch(denied, /bridge\.getLoginUser\(\).*?signIn\(\)/s);
});

test("permission management rejects unverified remote admins", async () => {
  const routes = new Map();
  const app = createApp();
  for (const method of ["get", "post", "put", "delete"]) {
    app[method] = (path, handler) => routes.set(`${method} ${path}`, handler);
  }
  await init(app, { appDir: APP_DIR, store: createStore() });
  for (const path of [
    "get /api/permissions", "put /api/roles/:name", "delete /api/roles/:name",
    "put /api/users/:uid/roles", "post /api/invitations", "post /api/cache/clear",
  ]) {
    let status = 200;
    let body;
    await routes.get(path)({
      abpilotOwner: true,
      get: (name) => name === "x-abpilot-endpoint-id" ? "remote-admin" : null,
    }, {
      setHeader() {}, status(code) { status = code; return this; },
      json(value) { body = value; },
    });
    assert.equal(status, 403, path);
    assert.equal(body.error, "owner_required", path);
  }
});

test("same-account remote devices manage workspace grants, not host credentials", async (t) => {
  const store = createStore();
  await store.set("account", {
    token: "owner-token", user: { user_id: "owner", email: "owner@example.com" },
    expiresAt: "2099-01-01T00:00:00Z",
  });
  let offline = false;
  let lookups = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === "/auth/me") return json({ user: { user_id: "owner", email: "owner@example.com" } });
    if (path.startsWith("/endpoints/")) {
      lookups++;
      if (offline) throw new Error("offline");
      if (path.endsWith("/owner-device")) return json({ uid: "owner" });
      if (path.endsWith("/invited-admin")) return json({ uid: "guest" });
      return json({}, 404);
    }
    if (path === "/invitations") {
      assert.equal(init.headers.authorization, "Bearer owner-token");
      return json({ uid: "guest", sent: true }, 201);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const routes = new Map();
  const app = createApp();
  for (const method of ["get", "post", "put", "delete"]) {
    app[method] = (path, handler) => routes.set(`${method} ${path}`, handler);
  }
  await init(app, { appDir: APP_DIR, store, external: { skills: () => ["notes"] } });
  async function request(path, body = {}, params = {}, caller = "owner-device") {
    const req = Readable.from([JSON.stringify(body)]);
    req.abpilotOwner = true;
    req.params = params;
    req.get = (name) => ({
      "x-abpilot-endpoint-id": caller, "x-abpilot-daemon": "1", "content-type": "application/json",
    })[name];
    let status = 200;
    let result;
    await routes.get(path)(req, {
      setHeader() {}, status(code) { status = code; return this; },
      json(value) { result = value; },
    });
    return { status, body: result };
  }
  assert.equal((await request("get /api/permissions")).status, 200);
  assert.equal((await request("put /api/roles/:name", { permissions: { notes: "read" } }, { name: "reader" })).status, 200);
  assert.equal((await request("post /api/invitations", { email: "guest@example.com", roles: ["reader"] })).status, 200);
  assert.equal((await request("put /api/users/:uid/roles", { roles: ["admin"] }, { uid: "guest" })).status, 200);
  const grants = await request("get /api/permissions");
  assert.deepEqual(grants.body.users.guest.roles, ["admin"]);
  assert.equal((await request("delete /api/roles/:name", {}, { name: "reader" })).status, 200);
  assert.equal(lookups, 6, "each management request revalidates the caller, bypassing UID cache");
  const cache = await request("post /api/cache/clear");
  assert.equal(cache.status, 200);
  assert.equal(typeof cache.body.cleared, "number");
  assert.equal(cache.body.cache.entries, 0);
  assert.equal(cache.body.signedIn, true);
  for (const caller of ["invited-admin", "unknown"]) {
    const result = await request("get /api/permissions", {}, {}, caller);
    assert.equal(result.status, 403);
    assert.equal(result.body.error, "owner_required");
  }
  offline = true;
  assert.equal((await request("get /api/permissions")).status, 403, "cached owner cannot authorize management offline");
  assert.equal((await request("post /api/logout")).body.error, "local_only");
});

test("a signed-out device loses access even though its uid looked up recently", async (t) => {
  const store = createStore();
  const endpoint = "owner-device";
  await store.set("account", {
    token: "owner-token",
    user: { user_id: "owner", email: "owner@example.com" },
    endpoint,
    endpointUid: "owner",
    endpointRegisteredAt: "2026-01-01T00:00:00Z",
    expiresAt: "2099-01-01T00:00:00Z",
  });
  // Seed the owner's workspace grants: an invited account may read `notes`.
  const hash = createHash("sha256").update(realpathSync(APP_DIR)).digest("hex");
  await store.set(`permissions:${hash}:owner`, {
    roles: { admin: {}, anonymous: { notes: "read" } },
    users: {},
  });

  let registered = true;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === "/auth/me") return json({ user: { user_id: "owner", email: "owner@example.com" } });
    if (path === "/endpoints/peer") {
      return registered
        ? json({ endpoint: "peer", uid: "guest" })
        : json({ error: "endpoint_not_found", message: "not found" }, 404);
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  let permissions = null;
  await init(createApp(), {
    appDir: APP_DIR,
    store,
    gateway: { endpointId: () => endpoint },
    external: {
      status: () => null,
      skills: () => ["notes"],
      permissions: (handler) => {
        permissions = handler;
      },
    },
  });
  assert.equal(typeof permissions, "function");

  const signedIn = await permissions({ endpointId: "peer", skillApp: "notes" });
  assert.equal(signedIn.uid, "guest");
  assert.equal(signedIn.permission, "read");

  // The peer signs out: its registry entry disappears, but this host receives no
  // notification. The positive uid it just cached must not keep admitting it.
  registered = false;
  const signedOut = await permissions({ endpointId: "peer", skillApp: "notes", identity: "forged" });
  assert.equal(signedOut.uid, null);
  assert.equal(signedOut.permission, "none");
});
