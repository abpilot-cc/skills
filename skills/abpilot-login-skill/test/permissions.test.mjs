import assert from "node:assert/strict";
import { test } from "node:test";
import { createPermissions } from "../app/permissions.js";

function fixture() {
  const saved = new Map();
  let current = { token: "secret", user: { user_id: "owner" } };
  const store = { get: async (k) => structuredClone(saved.get(k)), set: async (k, v) => saved.set(k, structuredClone(v)) };
  const options = {
    store, workspace: "/workspace/a", account: async () => current,
    resolveUid: async (endpoint) => ({ uid: { own: "owner", guest: "guest", other: "other" }[endpoint] ?? null }),
    invite: async () => ({ uid: "guest", nickname: "Friend", sent: true }),
  };
  return { service: createPermissions(options), options, setAccount: (v) => { current = v; } };
}

test("default roles require sign-in; owner is always admin and unknown endpoints are denied", async () => {
  const { service, setAccount } = fixture();
  assert.deepEqual(Object.keys((await service.list()).roles), ["admin", "anonymous"]);
  const owner = await service.resolve({ endpointId: "own", skillApp: "notes" });
  assert.equal(owner.permission, "write");
  assert.equal(owner.chat, true);
  assert.deepEqual(owner.roles, ["admin"]);
  assert.equal((await service.resolve({ endpointId: "missing", skillApp: "notes" })).uid, null);
  assert.equal((await service.resolve({ endpointId: "guest", skillApp: "notes" })).permission, "none");
  await service.saveRole("anonymous", { notes: "read" });
  assert.equal((await service.resolve({ endpointId: "guest", skillApp: "notes" })).permission, "read");
  // The shell ranks the caller's best grant, so a user who can read one skill
  // still opens the workspace instead of the no-permission page.
  assert.equal((await service.resolve({ endpointId: "guest", skillApp: null })).permission, "read");
  assert.equal((await service.resolve({ endpointId: "missing", skillApp: "notes" })).permission, "none");
  setAccount(null);
  assert.equal((await service.resolve({ endpointId: "own", skillApp: "notes" })).permission, "none");
  await assert.rejects(service.list(), { status: 401 });
});

test("email invitations bind UID to multiple roles; max grant and admin-only AI", async () => {
  const { service } = fixture();
  await service.saveRole("reader", { notes: "read", calendar: "write" });
  await service.saveRole("editor", { notes: "write", calendar: "none" });
  await service.inviteUser("Friend@example.com", ["reader", "editor"]);
  assert.equal((await service.list()).users.guest.email, "friend@example.com");
  assert.equal((await service.list()).users.guest.nickname, "Friend");
  let result = await service.resolve({ endpointId: "guest", skillApp: "notes" });
  assert.equal(result.nickname, "Friend");
  assert.equal(result.permission, "write");
  assert.equal(result.chat, false);
  assert.equal((await service.resolve({ endpointId: "guest", skillApp: "calendar" })).permission, "write");
  await service.assign("guest", ["admin"]);
  result = await service.resolve({ endpointId: "guest", skillApp: "anything" });
  assert.equal(result.chat, true);
  assert.equal(result.permission, "write");
  await service.assign("guest", []);
  assert.equal((await service.resolve({ endpointId: "guest", skillApp: "notes" })).permission, "none");
});

test("notification delivery re-resolves the sender instead of trusting the uid cache", async () => {
  const calls = [];
  const saved = new Map();
  const service = createPermissions({
    store: {
      get: async (key) => structuredClone(saved.get(key)),
      set: async (key, value) => saved.set(key, structuredClone(value)),
    },
    workspace: "/workspace/a",
    account: async () => ({ token: "secret", user: { user_id: "owner" } }),
    resolveUid: async (endpoint, options = {}) => {
      calls.push({
        endpoint,
        force: options.force === true,
        revalidate: options.revalidate === true,
      });
      return { uid: endpoint === "own" ? "owner" : null };
    },
    invite: async () => ({ uid: "guest", sent: true }),
  });

  const notification = await service.resolve({
    endpointId: "own",
    skillApp: null,
    path: "/api/notifications",
  });
  assert.equal(notification.admin, true);
  assert.deepEqual(calls.at(-1), { endpoint: "own", force: true, revalidate: true });

  await service.resolve({ endpointId: "own", skillApp: null });
  assert.deepEqual(calls.at(-1), { endpoint: "own", force: false, revalidate: true });
});

test("a verified gateway identity is authoritative and skips the registry lookup", async () => {
  const calls = [];
  const saved = new Map();
  const service = createPermissions({
    store: {
      get: async (key) => structuredClone(saved.get(key)),
      set: async (key, value) => saved.set(key, structuredClone(value)),
    },
    workspace: "/workspace/a",
    account: async () => ({ token: "secret", user: { user_id: "owner" } }),
    resolveUid: async (endpoint) => {
      calls.push(endpoint);
      return { uid: endpoint === "peer" ? "guest" : null };
    },
    verifyIdentity: async (token, endpoint) =>
      token === "good" ? { sub: "guest", ep: endpoint } : null,
    invite: async () => ({ uid: "guest", sent: true }),
  });
  await service.saveRole("anonymous", { notes: "read" });

  let result = await service.resolve({ endpointId: "peer", skillApp: "notes", identity: "good" });
  assert.equal(result.uid, "guest");
  assert.equal(result.permission, "read");
  assert.deepEqual(calls, []);

  // An invalid/expired/unknown assertion falls back to the registry.
  result = await service.resolve({ endpointId: "peer", skillApp: "notes", identity: "bad" });
  assert.equal(result.uid, "guest");
  assert.deepEqual(calls, ["peer"]);
});

test("a caller that cannot prove its identity is revalidated after sign-out instead of trusting a cached uid", async () => {
  // Model the real service: a positive lookup is cached, a fresh negative one is
  // reused, and a fallback lookup asks for revalidation.
  const registry = new Map([["peer", "guest"]]);
  const cache = new Map();
  const calls = [];
  const saved = new Map();
  const service = createPermissions({
    store: {
      get: async (key) => structuredClone(saved.get(key)),
      set: async (key, value) => saved.set(key, structuredClone(value)),
    },
    workspace: "/workspace/a",
    account: async () => ({ token: "secret", user: { user_id: "owner" } }),
    resolveUid: async (endpoint, options = {}) => {
      calls.push({
        endpoint,
        force: options.force === true,
        revalidate: options.revalidate === true,
      });
      const hit = cache.get(endpoint);
      if (hit && !options.force && !(options.revalidate && hit.uid)) return hit;
      const uid = registry.get(endpoint) ?? null;
      const result = { endpoint, uid, cached: false };
      cache.set(endpoint, { ...result, cached: true });
      return result;
    },
    verifyIdentity: async (token, endpoint) =>
      token === "fresh" ? { sub: "guest", ep: endpoint } : null,
    invite: async () => ({ uid: "guest", sent: true }),
  });
  await service.saveRole("anonymous", { notes: "read" });

  // The peer is signed in and its endpoint is registered.
  const signedIn = await service.resolve({ endpointId: "peer", skillApp: "notes" });
  assert.equal(signedIn.uid, "guest");
  assert.equal(signedIn.permission, "read");
  assert.deepEqual(calls.at(-1), { endpoint: "peer", force: false, revalidate: true });

  // Signing out removes the registry entry, but the host received no
  // notification. The cached positive lookup must not keep admitting the device,
  // and a bogus assertion must not be able to keep that stale entry alive.
  registry.delete("peer");
  const signedOut = await service.resolve({
    endpointId: "peer",
    skillApp: "notes",
    identity: "forged",
  });
  assert.equal(signedOut.uid, null);
  assert.equal(signedOut.permission, "none");

  // A caller that can still prove its identity is admitted offline even though
  // the registry no longer lists it.
  const proven = await service.resolve({
    endpointId: "peer",
    skillApp: "notes",
    identity: "fresh",
  });
  assert.equal(proven.uid, "guest");
  assert.equal(proven.permission, "read");
});

test("workspace and owner isolation, persistence, deletion, validation and concurrent edits", async () => {
  const { service, options, setAccount } = fixture();
  await Promise.all([
    service.saveRole("reader", { notes: "read" }),
    service.saveRole("editor", { notes: "write" }),
  ]);
  await service.assign("guest", ["reader", "editor"]);
  const restored = createPermissions(options);
  assert.deepEqual((await restored.list()).users.guest.roles, ["reader", "editor"]);
  await restored.deleteRole("editor");
  assert.deepEqual((await restored.list()).users.guest.roles, ["reader"]);
  await assert.rejects(service.deleteRole("admin"), { code: "builtin_role" });
  await assert.rejects(service.deleteRole("anonymous"), { code: "builtin_role" });
  await assert.rejects(service.saveRole("admin", {}), { code: "builtin_role" });
  await assert.rejects(service.saveRole("__proto__", {}), { code: "invalid_role" });
  await assert.rejects(service.saveRole("reader", { notes: "super" }), { code: "invalid_permission" });
  await assert.rejects(service.assign("guest", ["missing"]), { code: "invalid_roles" });
  const other = createPermissions({ ...options, workspace: "/workspace/b" });
  assert.deepEqual(Object.keys((await other.list()).roles), ["admin", "anonymous"]);
  setAccount({ token: "other-token", user: { user_id: "other" } });
  assert.deepEqual(Object.keys((await service.list()).roles), ["admin", "anonymous"]);
  setAccount({ token: "expired", user: { user_id: "owner" }, expiresAt: "2000-01-01T00:00:00Z" });
  assert.equal((await service.resolve({ endpointId: "own", skillApp: "notes" })).admin, false);
});
