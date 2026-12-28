import assert from "node:assert/strict";
import test from "node:test";

import { ApiError, createAccountService } from "../app/service.js";

const LOCAL_ENDPOINT = "endpoint-local";

test("Desktop sessions replace workspace OTP and drive permission checks without persisting a credential", async () => {
  const store = createStore(), auth = createAuth();
  await store.set("account", { token: "old-workspace-token", user: { user_id: "previous" } });
  let session = { desktop: true, ready: true, user: { id: "alice", email: "a@example.com" }, sessionKey: "instance:1" };
  const calls = [];
  const service = createAccountService({ store, auth, endpointId: LOCAL_ENDPOINT, fetch: assert.fail,
    desktopAccount: {
      session: async () => session,
      request: async (input) => {
        calls.push(input);
        assert.equal(input.sessionKey, session.sessionKey);
        if (input.action === "logout") { session = { ...session, user: null }; return { status: 200 }; }
        return { status: 200, body: { uid: "alice" } };
      },
    },
  });
  await service.restore();
  assert.equal(auth.user.id, "alice");
  assert.equal(auth.user.name, "a");
  session.user.nickname = "阿丽";
  assert.equal((await service.state()).name, "阿丽");
  assert.equal(auth.user.nickname, "阿丽");
  assert.equal(await store.get("account"), null);
  assert.equal((await service.aiAccount()).endpoint.registered, true);
  assert.doesNotMatch(JSON.stringify(await service.state()), /instance:1|old-workspace-token/);
  assert.equal(await service.authorize({ endpointId: "mobile" }), true);
  assert.equal(calls[0].path, "/endpoints/mobile");
  // The uid lookup is cached even when Desktop brokers the account, so a busy
  // external caller does not turn every request into an auth-service round trip.
  assert.equal(await service.authorize({ endpointId: "mobile" }), true);
  assert.equal(calls.length, 1);
  assert.equal((await service.state()).cache.entries, 1);
  session = { ...session, sessionKey: "instance:2", user: { id: "bob" } };
  assert.equal(await service.authorize({ endpointId: "mobile" }), false);
  assert.equal(calls.length, 2);
  assert.equal(auth.user.id, "bob");
  await assert.rejects(service.requestCode("u@example.com"), { code: "desktop_account" });
  await assert.rejects(service.verifyCode("u@example.com", "123456"), { code: "desktop_account" });
  assert.equal((await service.signOut()).signedIn, false);
  assert.equal(auth.user, null);
  assert.equal(await service.authorize({ endpointId: LOCAL_ENDPOINT }), false);
});

test("invitations use normalized email and retain the UID on a rate-limited resend", async () => {
  const store = createStore();
  await store.set("account", { token: "private-token", user: { user_id: "owner" } });
  let status = 201;
  const service = createAccountService({
    store,
    fetch: async (url, init) => {
      assert.equal(url.pathname, "/invitations");
      assert.equal(init.headers.authorization, "Bearer private-token");
      assert.deepEqual(JSON.parse(init.body), { email: "friend@example.com" });
      return json(status, status === 201 ? { uid: "guest", sent: true } : { uid: "guest", nickname: "友", error: "rate_limited" });
    },
  });
  assert.deepEqual(await service.invite(" Friend@Example.com "), { uid: "guest", sent: true });
  status = 429;
  assert.deepEqual(await service.invite("friend@example.com"), { uid: "guest", nickname: "友", sent: false });
  await assert.rejects(service.invite("invalid"), { code: "invalid_email" });
});

function createStore() {
  const data = new Map();
  return {
    data,
    async get(key) {
      return data.has(key) ? data.get(key) : null;
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async delete(key) {
      return data.delete(key);
    },
  };
}

function createAuth() {
  return {
    user: null,
    setUser(user) {
      this.user = user;
    },
    clear() {
      this.user = null;
    },
  };
}

function json(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Minimal `cc_abpilot` auth service: enough of request-code / verify-code /
// me / endpoints to exercise the skill without network access.
function createServer() {
  const calls = [];
  const registry = new Map();
  const tokens = new Map();
  const state = {
    rejectTokens: false,
    nextToken: 1,
    meGate: null,
  };

  function currentUid(init) {
    if (state.rejectTokens) return null;
    const header = init?.headers?.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    return tokens.get(token) ?? null;
  }

  async function fetchImpl(url, init = {}) {
    const parsed = url instanceof URL ? url : new URL(String(url));
    const path = parsed.pathname;
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, method, body, headers: init.headers ?? {} });

    if (path === "/auth/request-code" && method === "POST") {
      return json(200, { ok: true });
    }

    if (path === "/auth/verify-code" && method === "POST") {
      if (body?.code !== "123456") {
        return json(400, { error: "invalid_code", message: "code wrong or expired" });
      }
      const uid = `usr_login_${state.nextToken++}`;
      const token = `token-${uid}`;
      tokens.set(token, uid);
      return json(200, {
        token,
        token_type: "Bearer",
        expires_in: 3600,
        user: { user_id: uid, email: body.email, nickname: "小明" },
      });
    }

    if (path === "/auth/me" && method === "PUT") {
      const uid = currentUid(init);
      assert.ok(uid);
      return json(200, { user: { user_id: uid, email: "user@example.com", nickname: body.nickname } });
    }
    if (path === "/auth/me" && method === "GET") {
      if (state.meGate) await state.meGate;
      const uid = currentUid(init);
      if (!uid) return json(401, { error: "unauthorized", message: "no session" });
      return json(200, { user: { user_id: uid, email: "user@example.com", status: "active" } });
    }

    if (path === "/endpoints" && method === "POST") {
      const uid = currentUid(init);
      if (!uid) return json(401, { error: "unauthorized", message: "no session" });
      if (registry.has(body.endpoint)) {
        return json(409, { error: "endpoint_exists", message: "already registered" });
      }
      registry.set(body.endpoint, uid);
      return json(201, { endpoint: { endpoint: body.endpoint, uid, created_at: "now" } });
    }

    if (path === "/endpoints" && method === "GET") {
      const uid = currentUid(init);
      if (!uid) return json(401, { error: "unauthorized", message: "no session" });
      const endpoints = [...registry.entries()]
        .filter(([, owner]) => owner === uid)
        .map(([endpoint]) => ({ endpoint, created_at: "2026-01-01T00:00:00Z" }));
      return json(200, { endpoints });
    }

    if (path.startsWith("/endpoints/") && method === "GET") {
      const name = decodeURIComponent(path.slice("/endpoints/".length));
      if (!currentUid(init)) {
        return json(401, { error: "unauthorized", message: "no session" });
      }
      const uid = registry.get(name);
      if (!uid) return json(404, { error: "endpoint_not_found", message: "not found" });
      return json(200, { endpoint: name, uid });
    }

    if (path.startsWith("/endpoints/") && method === "DELETE") {
      const name = decodeURIComponent(path.slice("/endpoints/".length));
      const uid = currentUid(init);
      if (!uid) return json(401, { error: "unauthorized", message: "no session" });
      if (!registry.has(name)) {
        return json(404, { error: "endpoint_not_found", message: "not found" });
      }
      if (registry.get(name) !== uid) {
        return json(403, { error: "forbidden", message: "not your endpoint" });
      }
      registry.delete(name);
      return json(200, { ok: true });
    }

    return json(404, { error: "not_found", message: `no route: ${method} ${path}` });
  }

  return { fetchImpl, calls, registry, tokens, state };
}

async function loggedInService(options = {}) {
  const store = createStore();
  const auth = createAuth();
  const server = createServer();
  const service = createAccountService({
    store,
    auth,
    endpointId: () => LOCAL_ENDPOINT,
    authUrl: "https://auth.test/",
    fetch: server.fetchImpl,
    workspaces: options.workspaces ?? null,
  });
  await service.restore();
  const result = await service.verifyCode("User@Example.com", "123456");
  return { service, store, auth, server, result };
}

test("nickname changes update the shared account and sidebar, preserving identity", async () => {
  const { service, store, auth, result } = await loggedInService();
  assert.equal(result.name, "小明");
  for (const invalid of [" ", "\u200b", "x\ny", "😀".repeat(255), 123]) {
    await assert.rejects(service.updateNickname(invalid), { code: "invalid_nickname" });
  }
  const next = await service.updateNickname("  😀星  ");
  assert.equal(next.name, "😀星");
  assert.equal(auth.user.name, next.name);
  assert.equal(auth.user.id, result.user.user_id);
  assert.equal((await store.get("account")).user.nickname, next.name);
  assert.equal((await service.aiAccount()).user.nickname, next.name);
});

test("email login registers the local endpoint and reports the account", async () => {
  const { service, store, auth, server, result } = await loggedInService();

  assert.equal(result.signedIn, true);
  assert.equal(result.user.email, "user@example.com");
  assert.deepEqual(result.authServer, { custom: false });
  assert.equal("authUrl" in result, false);
  assert.equal(result.endpoint.local, LOCAL_ENDPOINT);
  assert.equal(result.endpoint.registered, true);
  assert.equal(result.endpoint.uid, result.user.user_id);
  assert.equal(auth.user.id, result.user.user_id);
  assert.equal(server.registry.get(LOCAL_ENDPOINT), result.user.user_id);

  // The token lives in the UI's shared store, not a private file.
  const account = store.data.get("account");
  assert.equal(account.token, `token-${result.user.user_id}`);
  assert.equal(account.user.user_id, result.user.user_id);
});

test("endpoint -> uid lookups are cached unless forced", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  server.registry.set("peer-other", "usr_other");

  const first = await service.resolveUid("peer-owned");
  assert.equal(first.uid, result.user.user_id);
  assert.equal(first.cached, false);

  const lookupCalls = () =>
    server.calls.filter((call) => call.path === "/endpoints/peer-owned").length;
  assert.equal(lookupCalls(), 1);

  const second = await service.resolveUid("peer-owned");
  assert.equal(second.uid, result.user.user_id);
  assert.equal(second.cached, true);
  assert.equal(lookupCalls(), 1);

  await service.resolveUid("peer-owned", { force: true });
  assert.equal(lookupCalls(), 2);

  // Negative results are cached briefly so unknown peers cannot drive a
  // request per access check.
  const missing = await service.resolveUid("missing-peer");
  assert.equal(missing.uid, null);
  await service.resolveUid("missing-peer");
  assert.equal(
    server.calls.filter((call) => call.path === "/endpoints/missing-peer").length,
    1
  );
});

test("revalidate skips a positive uid but reuses a fresh miss", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  const lookupCalls = () =>
    server.calls.filter((call) => call.path === "/endpoints/peer-owned").length;

  assert.equal((await service.resolveUid("peer-owned")).cached, false);
  assert.equal(lookupCalls(), 1);
  assert.equal((await service.resolveUid("peer-owned")).cached, true);
  assert.equal(lookupCalls(), 1);

  // An identity-less permission check revalidates the caller, so a positive
  // entry cannot outlive a sign-out this host never observed.
  const revalidated = await service.resolveUid("peer-owned", { revalidate: true });
  assert.equal(revalidated.cached, false);
  assert.equal(lookupCalls(), 2);

  // A fresh miss is still reused: a signed-out peer must not drive one
  // auth-service request per asset.
  server.registry.delete("peer-owned");
  const missing = await service.resolveUid("peer-owned", { revalidate: true });
  assert.equal(missing.uid, null);
  assert.equal(missing.cached, false);
  assert.equal(lookupCalls(), 3);
  const cachedMiss = await service.resolveUid("peer-owned", { revalidate: true });
  assert.equal(cachedMiss.uid, null);
  assert.equal(cachedMiss.cached, true);
  assert.equal(lookupCalls(), 3);
});

test("same-account endpoints are authorized, other accounts are not", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  server.registry.set("peer-other", "usr_other");

  assert.equal(await service.authorize({ endpointId: LOCAL_ENDPOINT }), true);
  assert.equal(await service.authorize({ endpointId: "peer-owned" }), true);
  assert.equal(await service.authorize({ endpointId: "peer-other" }), false);
  assert.equal(await service.authorize({ endpointId: "" }), false);
});

test("endpoints can be listed and removed from the account", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("stale-device", result.user.user_id);
  server.registry.set("other-owned", "usr_other");

  const listed = await service.listEndpoints();
  assert.deepEqual(
    listed.endpoints.map((item) => item.endpoint).sort(),
    [LOCAL_ENDPOINT, "stale-device"].sort()
  );
  const local = listed.endpoints.find((item) => item.endpoint === LOCAL_ENDPOINT);
  assert.equal(local.current, true);
  assert.equal(local.registered, true);
  assert.equal(local.created_at, "2026-01-01T00:00:00Z");
  assert.equal(listed.endpoints.some((item) => item.endpoint === "other-owned"), false);

  const removed = await service.deleteEndpoint("stale-device");
  assert.equal(removed.deleted, true);
  assert.equal(removed.signedIn, true);
  assert.equal(server.registry.has("stale-device"), false);
  assert.deepEqual(
    (await service.listEndpoints()).endpoints.map((item) => item.endpoint),
    [LOCAL_ENDPOINT]
  );
});

test("the endpoint list is cached until a mutation invalidates it", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-two", result.user.user_id);
  const listCalls = () =>
    server.calls.filter((call) => call.path === "/endpoints" && call.method === "GET").length;

  assert.equal(listCalls(), 0);
  const first = await service.listEndpoints();
  assert.equal(first.endpoints.length, 2);
  const second = await service.listEndpoints();
  assert.deepEqual(second.endpoints, first.endpoints);
  assert.equal(listCalls(), 1);

  // Removing a device drops the projection, so the next read is authoritative.
  await service.deleteEndpoint("peer-two");
  const after = await service.listEndpoints();
  assert.deepEqual(
    after.endpoints.map((item) => item.endpoint),
    [LOCAL_ENDPOINT]
  );
  assert.equal(listCalls(), 2);
});

test("removing the local endpoint keeps the session and allows re-registration", async () => {
  const { service, server, result } = await loggedInService();

  const removed = await service.deleteEndpoint(LOCAL_ENDPOINT);
  assert.equal(removed.deleted, true);
  assert.equal(removed.local, true);
  assert.equal(removed.signedIn, true);
  assert.equal(removed.endpoint.registered, false);
  assert.equal(removed.endpoint.name, null);
  assert.equal(server.registry.has(LOCAL_ENDPOINT), false);

  const registered = await service.registerEndpoint();
  assert.equal(registered.endpoint.registered, true);
  assert.equal(registered.endpoint.uid, result.user.user_id);
  assert.equal(server.registry.get(LOCAL_ENDPOINT), result.user.user_id);
});

test("deleting an endpoint invalidates its cached owner lookup", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  const lookupCalls = () =>
    server.calls.filter((call) => call.path === "/endpoints/peer-owned" && call.method === "GET")
      .length;

  assert.equal((await service.resolveUid("peer-owned")).uid, result.user.user_id);
  assert.equal(lookupCalls(), 1);

  await service.deleteEndpoint("peer-owned");
  const after = await service.resolveUid("peer-owned");
  assert.equal(after.uid, null);
  assert.equal(after.cached, false);
  assert.equal(lookupCalls(), 2);
});

test("another account's endpoint cannot be deleted", async () => {
  const { service, server } = await loggedInService();
  server.registry.set("other-owned", "usr_other");

  await assert.rejects(
    () => service.deleteEndpoint("other-owned"),
    (err) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 403);
      assert.equal(err.code, "not_your_endpoint");
      return true;
    }
  );
  assert.equal(server.registry.has("other-owned"), true);
});

test("AI account view reports sign-in and endpoint without secrets", async () => {
  const { service, server, result } = await loggedInService();

  const view = await service.aiAccount();
  assert.equal(view.signedIn, true);
  assert.deepEqual(view.user, { user_id: result.user.user_id, email: "user@example.com", nickname: "小明" });
  assert.equal(typeof view.expiresAt, "string");
  assert.equal(view.endpoint.local, LOCAL_ENDPOINT);
  assert.equal(view.endpoint.name, LOCAL_ENDPOINT);
  assert.equal(view.endpoint.registered, true);
  assert.equal(view.endpoint.uid, result.user.user_id);
  assert.equal("authUrl" in view, false);
  assert.equal("token" in view, false);
  assert.equal(server.calls.length > 0, true);
});

test("AI endpoint list is empty when signed out and scoped to the account when signed in", async () => {
  const store = createStore();
  const server = createServer();
  const anon = createAccountService({
    store,
    endpointId: () => LOCAL_ENDPOINT,
    authUrl: "https://auth.test/",
    fetch: server.fetchImpl,
  });
  await anon.restore();

  const account = await anon.aiAccount();
  assert.equal(account.signedIn, false);
  assert.equal(account.user, null);
  assert.equal(account.endpoint.local, LOCAL_ENDPOINT);
  assert.equal(account.endpoint.registered, false);
  assert.deepEqual(await anon.aiEndpoints(), {
    signedIn: false,
    user_id: null,
    endpoints: [],
  });
  assert.equal(server.calls.length, 0);

  const { service, server: signedInServer, result } = await loggedInService();
  signedInServer.registry.set("stale-device", result.user.user_id);
  signedInServer.registry.set("other-owned", "usr_other");

  const view = await service.aiEndpoints();
  assert.equal(view.signedIn, true);
  assert.equal(view.user_id, result.user.user_id);
  assert.deepEqual(
    view.endpoints.map((item) => item.endpoint).sort(),
    [LOCAL_ENDPOINT, "stale-device"].sort()
  );
  assert.equal(view.endpoints.some((item) => item.endpoint === "other-owned"), false);
  assert.equal(view.endpoints.find((item) => item.endpoint === LOCAL_ENDPOINT).current, true);
  assert.ok(view.endpoints.every((item) => !("uid" in item)));
});

test("sign-out deletes the endpoint and the local token", async () => {
  const { service, store, auth, server, result } = await loggedInService();
  assert.equal(server.registry.get(LOCAL_ENDPOINT), result.user.user_id);

  const signedOut = await service.signOut();
  assert.equal(signedOut.signedIn, false);
  assert.equal(signedOut.endpointRemoved, true);
  assert.equal(auth.user, null);
  assert.equal(server.registry.has(LOCAL_ENDPOINT), false);
  assert.equal(store.data.has("account"), false);
  assert.equal(store.data.has("uid-cache"), false);
});

test("an invalid token still clears the local session", async () => {
  const { service, store, auth, server } = await loggedInService();
  server.state.rejectTokens = true;

  const signedOut = await service.signOut();
  assert.equal(signedOut.signedIn, false);
  assert.equal(signedOut.endpointRemoved, false);
  assert.equal(auth.user, null);
  assert.equal(store.data.has("account"), false);
});

test("request-code rejects malformed email addresses locally", async () => {
  const { service, server } = await loggedInService();
  const before = server.calls.length;
  await assert.rejects(() => service.requestCode("not-an-email"), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, "invalid_email");
    return true;
  });
  assert.equal(server.calls.length, before);
});

test("a slow session check cannot undo a saved nickname", async () => {
  const { service, server, auth } = await loggedInService();
  let release;
  server.state.meGate = new Promise((resolve) => { release = resolve; });
  const pending = service.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  await service.updateNickname("New name");
  release();
  assert.equal((await pending).name, "New name");
  assert.equal(auth.user.name, "New name");
});

test("a slow session check cannot overwrite a newer sign-in", async () => {
  const { service, server } = await loggedInService();
  let release;
  server.state.meGate = new Promise((resolve) => {
    release = resolve;
  });

  const pending = service.refresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const switched = await service.verifyCode("other@example.com", "123456");
  assert.equal(switched.user.email, "other@example.com");

  release();
  await pending;
  const current = await service.state();
  assert.equal(current.user.email, "other@example.com");
});

test("changing the auth server clears the session without exposing its address", async () => {
  const { service, store } = await loggedInService();
  assert.equal((await service.state()).authServer.custom, false);

  const next = await service.setAuthUrl("https://dev.auth.test/");
  assert.deepEqual(next.authServer, { custom: true });
  assert.equal(next.signedIn, false);
  assert.equal("authUrl" in next, false);
  assert.equal(store.data.has("account"), false);

  const reset = await service.resetAuthUrl();
  assert.deepEqual(reset.authServer, { custom: false });
  assert.equal(reset.signedIn, false);
  assert.equal(store.data.has("config"), false);
});

test("the auth server address never leaves the service", async () => {
  const { service } = await loggedInService();
  await service.setAuthUrl("https://dev.auth.test/");

  const views = [await service.state(), await service.aiAccount(), await service.aiEndpoints()];
  for (const view of views) {
    assert.equal(JSON.stringify(view).includes("dev.auth.test"), false);
  }
});

test("workspaces degrade to a warning when the host has no peer primitives", async () => {
  const { service } = await loggedInService();

  const list = await service.listWorkspaces();
  assert.equal(list.signedIn, true);
  assert.deepEqual(list.devices, []);
  assert.match(list.warning, /ABPilot daemon/);
  assert.equal((await service.aiWorkspaces()).warning, list.warning);
});

test("workspaces join the account's endpoints with each device's manifest", async () => {
  const pinned = [];
  const fetched = [];
  const workspaces = {
    url: () => "http://127.0.0.1:49405",
    routes: () => [{ workdir: "0123456789abcdef", base: "http://127.0.0.1:1" }],
    pinPeer: async (label) => {
      pinned.push(label);
      return { endpointId: label, pinned: true };
    },
    unpinPeer: async (label) => ({ endpointId: label, removed: true }),
    peerManifests: async (labels) =>
      labels.map((endpointId) => ({
        endpointId,
        online: endpointId === "peer-remote",
        workspaces:
          endpointId === "peer-remote"
            ? [{ workhash: "aaaabbbbccddeeff", title: null }]
            : [],
        error: endpointId === "peer-sleeping" ? "the peer did not answer" : null,
      })),
    fetch: async (path) => {
      fetched.push(path);
      return new Response(JSON.stringify({ title: "Remote Repo" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    urlFor: (endpoint, workhash) => `http://127.0.0.1:49405/${endpoint}/${workhash}/`,
  };

  const { service, server } = await loggedInService({ workspaces });
  server.registry.set("peer-remote", (await service.state()).user.user_id);
  server.registry.set("peer-sleeping", (await service.state()).user.user_id);

  const list = await service.listWorkspaces();
  assert.equal(list.signedIn, true);
  assert.equal(list.warning, null);
  assert.deepEqual(pinned.sort(), ["peer-remote", "peer-sleeping"]);

  const local = list.devices.find((device) => device.current);
  assert.equal(local.endpoint, LOCAL_ENDPOINT);
  assert.equal(local.online, true);
  assert.equal(local.workspaces[0].workhash, "0123456789");
  // The loopback service did not answer its title document, so the hash stands
  // in for the name instead of hiding the workspace.
  assert.equal(local.workspaces[0].title, "0123456789");

  const remote = list.devices.find((device) => device.endpoint === "peer-remote");
  assert.equal(remote.online, true);
  assert.equal(remote.workspaces[0].workhash, "aaaabbbbcc");
  assert.equal(remote.workspaces[0].title, "Remote Repo");
  assert.equal(
    remote.workspaces[0].deepLink,
    "abpilot://open/peer-remote/aaaabbbbcc/"
  );
  assert.equal(
    remote.workspaces[0].url,
    "http://127.0.0.1:49405/peer-remote/aaaabbbbcc/"
  );
  assert.deepEqual(fetched, ["/peer-remote/aaaabbbbccddeeff/manifest.json"]);

  const sleeping = list.devices.find((device) => device.endpoint === "peer-sleeping");
  assert.equal(sleeping.online, false);
  assert.equal(sleeping.error, "the peer did not answer");
  assert.deepEqual(sleeping.workspaces, []);
});

test("sign-in and sign-out no longer fan out peer notifications", async () => {
  const fetched = [];
  const workspaces = {
    url: () => "http://127.0.0.1:49405",
    peerManifests: async (labels) =>
      labels.map((endpointId) => ({
        endpointId,
        online: true,
        workspaces: [{ workhash: "aaaabbbbccddeeff" }],
        error: null,
      })),
    fetch: async (path, init = {}) => {
      fetched.push({ path, method: init.method, body: init.body });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    pinPeer: async () => ({}),
    unpinPeer: async () => ({}),
    urlFor: () => null,
  };
  const { service, server, result } = await loggedInService({ workspaces });
  server.registry.set("peer-remote", result.user.user_id);

  // Sign-in already ran inside `loggedInService`; the gateway identity
  // assertion replaces the old account-change fan-out.
  assert.deepEqual(fetched, []);

  await service.signOut();
  assert.deepEqual(fetched, []);
});

test("a remote account change invalidates only the sender and defers the lookup", async () => {
  const { service, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  server.registry.set("peer-stable", result.user.user_id);
  const lookups = (name) =>
    server.calls.filter((call) => call.path === `/endpoints/${name}`).length;

  // Warm both lookups through the real path so the cache holds one entry each.
  assert.equal((await service.resolveUid("peer-owned")).cached, false);
  assert.equal((await service.resolveUid("peer-stable")).cached, false);
  assert.equal(lookups("peer-owned"), 1);
  assert.equal(lookups("peer-stable"), 1);

  const before = server.calls.length;
  await service.applyAccountChange({ source: "peer-owned", event: "signed_in" });
  // The hint itself must not read the auth service: no `/auth/me`, no
  // `/endpoints`, no re-registration.
  assert.equal(server.calls.length, before);
  assert.equal(server.calls.filter((call) => call.path === "/auth/me").length, 0);

  // Only the sender's entry was dropped; another endpoint keeps its cached uid.
  const other = await service.resolveUid("peer-stable");
  assert.equal(other.cached, true);
  assert.equal(lookups("peer-stable"), 1);

  // The next lookup is the one that re-reads the sender, and only once.
  const resolved = await service.resolveUid("peer-owned");
  assert.equal(resolved.uid, result.user.user_id);
  assert.equal(resolved.cached, false);
  assert.equal(lookups("peer-owned"), 2);
  assert.equal((await service.resolveUid("peer-owned")).cached, true);

  await service.applyAccountChange({ source: "peer-owned", event: "signed_out" });
  const after = await service.resolveUid("peer-owned");
  assert.equal(after.cached, false);
  assert.equal(after.uid, result.user.user_id);
  assert.equal(lookups("peer-owned"), 3);
});

test("clearing the permission cache re-queries the auth service without signing out", async () => {
  const { service, store, server, result } = await loggedInService();
  server.registry.set("peer-owned", result.user.user_id);
  const lookupCalls = () =>
    server.calls.filter(
      (call) => call.path === "/endpoints/peer-owned" && call.method === "GET"
    ).length;

  assert.equal((await service.resolveUid("peer-owned")).cached, false);
  assert.equal(lookupCalls(), 1);
  assert.equal((await service.resolveUid("peer-owned")).cached, true);
  assert.equal(lookupCalls(), 1);

  const cleared = await service.clearPermissionCache();
  assert.equal(cleared.cleared, 2); // local endpoint + peer-owned
  assert.equal(cleared.cache.entries, 0);
  assert.equal(cleared.cache.updatedAt, null);
  assert.equal(cleared.signedIn, true);
  assert.equal(store.data.has("uid-cache"), false);

  const after = await service.resolveUid("peer-owned");
  assert.equal(after.cached, false);
  assert.equal(after.uid, result.user.user_id);
  assert.equal(lookupCalls(), 2);
});
