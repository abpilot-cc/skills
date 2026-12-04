// Account service for the ABPilot login skill.
//
// Talks to the `cc_abpilot` auth service (the sibling `srv` project):
//   POST /auth/request-code   email -> one-time code
//   POST /auth/verify-code    email + code -> JWT (+ user)
//   GET  /auth/me             validate the stored JWT
//   POST /endpoints           register this iroh endpoint under the account
//   GET  /endpoints/:name     endpoint -> uid (used for same-account access)
//   DELETE /endpoints/:name   remove the endpoint on sign-out
//
// Everything persistent goes through the UI's shared store (`ctx.store`, one
// namespaced scope per skill), never a private file, and endpoint -> uid
// lookups are cached there so an external request does not hit the network
// every time.

export const DEFAULT_AUTH_URL =
  "https://5btchlheby6u46iaq7ttx62qdy0tzmut.lambda-url.us-east-1.on.aws";

const ACCOUNT_KEY = "account";
const CONFIG_KEY = "config";
const CACHE_KEY = "uid-cache";

const UID_TTL_MS = 5 * 60 * 1000;
// A device that just signed in is registered immediately, so a short negative
// TTL keeps the sign-in gate from waiting a full minute for its retry. It is
// still long enough that unknown peers cannot drive a lookup per request.
const UID_MISS_TTL_MS = 10 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

const ENDPOINT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A Desktop session key is only a generation identifier for the local broker;
// it is never an auth-service bearer credential.
export const sessionKey = (account) => account?.desktopSession ?? account?.token;

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeUser(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const id = String(value.user_id ?? value.userId ?? value.sub ?? "").trim();
  const email = normalizeEmail(value.email);
  if (!id && !email) return null;
  return {
    user_id: id || email,
    email: email || null,
    status: typeof value.status === "string" ? value.status : null,
  };
}

function displayName(user) {
  if (!user) return "";
  const email = user.email ?? "";
  const local = email.includes("@") ? email.slice(0, email.indexOf("@")) : email;
  return local || user.user_id;
}

function normalizeAuthUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new ApiError(400, "invalid_auth_url", "The auth service URL is not valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(400, "invalid_auth_url", "The auth service URL must use http or https.");
  }
  return url.toString().replace(/\/+$/, "");
}

function hasStore(store) {
  return Boolean(
    store &&
      typeof store.get === "function" &&
      typeof store.set === "function" &&
      typeof store.delete === "function"
  );
}

export function createAccountService(options = {}) {
  const store = options.store;
  if (!hasStore(store)) {
    throw new Error("The login skill requires ctx.store from the ABPilot UI host");
  }

  const fetchImpl = options.fetch ?? ((url, init) => fetch(url, init));
  const endpointId =
    typeof options.endpointId === "function"
      ? options.endpointId
      : () => options.endpointId ?? null;
  const auth = options.auth ?? null;
  const desktop = options.desktopAccount ?? null;
  function standaloneOnly() {
    if (desktop) throw new ApiError(409, "desktop_account", "Use ABPilot Desktop to manage sign-in.");
  }
  const externalStatus =
    typeof options.externalStatus === "function" ? options.externalStatus : () => null;
  // Generic host primitives for peer manifests. The account layer is the only
  // place that knows these endpoints belong to one user; the daemon does not.
  const workspaces = options.workspaces ?? null;
  const defaultAuthUrl = normalizeAuthUrl(options.authUrl || DEFAULT_AUTH_URL);

  let loaded = false;
  let account = null;
  let configState = null;
  let cacheState = null;
  let cacheWrites = Promise.resolve();
  const inflight = new Map();

  // -------------------------------------------------------------------------
  // account + config
  // -------------------------------------------------------------------------

  async function readConfig() {
    const saved = await store.get(CONFIG_KEY);
    const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    try {
      return { authUrl: normalizeAuthUrl(source.authUrl || defaultAuthUrl) };
    } catch {
      return { authUrl: defaultAuthUrl };
    }
  }

  async function loadConfig() {
    configState = await readConfig();
    return configState;
  }

  async function ensureAuthUrl() {
    if (!configState) await loadConfig();
    return configState.authUrl;
  }

  // The auth service address is an implementation detail: it is never returned
  // by the API, only the fact that the default or a custom one is in use.
  async function authServer() {
    await ensureAuthUrl();
    return { custom: configState.authUrl !== defaultAuthUrl };
  }

  async function setAuthUrl(value) {
    standaloneOnly();
    const next = normalizeAuthUrl(value);
    configState = { authUrl: next };
    await store.set(CONFIG_KEY, configState);
    // A token belongs to one auth service; switching servers signs out.
    await clearSession();
    return state();
  }

  async function resetAuthUrl() {
    standaloneOnly();
    configState = { authUrl: defaultAuthUrl };
    await store.delete(CONFIG_KEY);
    await clearSession();
    return state();
  }

  async function loadAccount() {
    if (desktop) {
      const session = await desktop.session();
      if (session?.desktop && !loaded) {
        // A confirmed broker supersedes the workspace credential without
        // unregistering the device that the native host now owns.
        await store.delete(ACCOUNT_KEY);
        await store.delete(CACHE_KEY);
      }
      if (!session?.desktop || !session.ready || !session.user?.id || !session.sessionKey) {
        if (account || !loaded) auth?.clear();
        loaded = true;
        account = null;
        return null;
      }
      if (account?.desktopSession !== session.sessionKey) {
        account = {
          desktopSession: session.sessionKey,
          user: normalizeUser({ user_id: session.user.id, email: session.user.email }),
          endpoint: endpointId(), endpointUid: session.user.id,
        };
        syncAuthUser();
      }
      loaded = true;
      return account;
    }
    if (!loaded) {
      const saved = await store.get(ACCOUNT_KEY);
      account = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
      loaded = true;
    }
    return account;
  }

  async function writeAccount(next) {
    standaloneOnly();
    account = next;
    loaded = true;
    await store.set(ACCOUNT_KEY, next);
  }

  function syncAuthUser() {
    if (!auth) return;
    if (account?.user?.user_id) {
      auth.setUser({
        id: account.user.user_id,
        name: displayName(account.user),
        email: account.user.email ?? undefined,
      });
    } else {
      auth.clear();
    }
  }

  async function clearSession() {
    account = null;
    loaded = true;
    cacheState = null;
    inflight.clear();
    await store.delete(ACCOUNT_KEY);
    await store.delete(CACHE_KEY);
    if (auth) auth.clear();
  }

  // -------------------------------------------------------------------------
  // auth service client
  // -------------------------------------------------------------------------

  async function srv(path, options = {}) {
    const {
      method = "GET",
      body,
      token,
      notFoundOk = false,
      timeout = REQUEST_TIMEOUT_MS,
    } = options;
    if (desktop) {
      const result = await desktop.request({ sessionKey: token, method, path, body });
      if (result.status === 404 && notFoundOk) return { status: 404, body: null };
      if (!(result.status >= 200 && result.status < 300)) {
        const error = new ApiError(result.status || 502, result.body?.error || "account_error",
          result.body?.message || "Desktop account request failed.");
        error.uid = result.body?.uid;
        throw error;
      }
      return result;
    }
    // The stored override is only read here; it is never returned to callers.
    const base = `${(await ensureAuthUrl())}/`;
    const url = new URL(String(path).replace(/^\/+/, ""), base);
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          accept: "application/json",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      throw new ApiError(
        502,
        "network_error",
        `Cannot reach the auth service: ${err?.message ?? String(err)}`
      );
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    if (response.status === 404 && notFoundOk) {
      return { status: 404, body: null };
    }
    if (!response.ok) {
      const error = new ApiError(
        response.status,
        payload?.error ?? "http_error",
        payload?.message ?? `Auth service returned HTTP ${response.status}`
      );
      if (typeof payload?.uid === "string") error.uid = payload.uid;
      throw error;
    }
    return { status: response.status, body: payload };
  }

  // -------------------------------------------------------------------------
  // endpoint -> uid cache (shared store)
  // -------------------------------------------------------------------------

  async function readCache() {
    if (cacheState) return cacheState;
    const saved = await store.get(CACHE_KEY);
    const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const endpoints =
      source.endpoints && typeof source.endpoints === "object" && !Array.isArray(source.endpoints)
        ? { ...source.endpoints }
        : {};
    cacheState = {
      endpoints,
      updatedAt: Number(source.updatedAt ?? 0) || 0,
    };
    return cacheState;
  }

  function persistCache() {
    cacheWrites = cacheWrites
      .then(async () => {
        const state = await readCache();
        state.updatedAt = Date.now();
        await store.set(CACHE_KEY, state);
      })
      .catch(() => {});
    return cacheWrites;
  }

  async function setCachedUid(endpoint, uid) {
    const cache = await readCache();
    cache.endpoints[endpoint] = { uid: uid ?? null, at: Date.now() };
    await persistCache();
  }

  async function cachedUid(endpoint, { force = false } = {}) {
    const cache = await readCache();
    const hit = cache.endpoints[endpoint];
    if (!hit || force) return null;
    const ttl = hit.uid ? UID_TTL_MS : UID_MISS_TTL_MS;
    if (Date.now() - Number(hit.at ?? 0) >= ttl) return null;
    return hit;
  }

  async function forgetCachedUid(endpoint) {
    const cache = await readCache();
    if (!Object.hasOwn(cache.endpoints, endpoint)) return false;
    delete cache.endpoints[endpoint];
    await persistCache();
    return true;
  }

  // -------------------------------------------------------------------------
  // endpoint registry
  // -------------------------------------------------------------------------

  async function ensureEndpoint(current = account) {
    if (desktop) return; // The native login completes registration before publishing the profile.
    if (!current?.token) return null;
    const local = endpointId();
    if (!local) {
      current.endpointError = "The ABPilot endpoint id is not available yet.";
      await writeAccount(current);
      return null;
    }
    if (!ENDPOINT_RE.test(local)) {
      current.endpointError = "The ABPilot endpoint id cannot be registered.";
      await writeAccount(current);
      return null;
    }
    if (current.endpoint === local && current.endpointRegisteredAt) {
      return { endpoint: local, uid: current.endpointUid ?? null, reused: true };
    }

    let uid = null;
    let created = false;
    try {
      try {
        const result = await srv("/endpoints", {
          method: "POST",
          token: current.token,
          body: { endpoint: local },
        });
        uid = result.body?.endpoint?.uid ?? current.user?.user_id ?? null;
        created = true;
      } catch (err) {
        if (err.status !== 409) throw err;
        const result = await srv(`/endpoints/${encodeURIComponent(local)}`, {
          token: current.token,
        });
        uid = result.body?.uid ?? null;
        if (uid && current.user?.user_id && uid !== current.user.user_id) {
          throw new ApiError(
            409,
            "endpoint_conflict",
            "This endpoint is already registered to another account."
          );
        }
      }

      // A sign-out or a different sign-in may have replaced the session while
      // the registry calls were in flight; never resurrect the old token.
      if (account?.token !== current.token) return null;

      current.endpoint = local;
      current.endpointUid = uid ?? current.user?.user_id ?? null;
      current.endpointRegisteredAt = new Date().toISOString();
      current.endpointError = null;
      await writeAccount(current);
      await setCachedUid(local, current.endpointUid);
      return { endpoint: local, uid: current.endpointUid, created };
    } catch (err) {
      if (account?.token === current.token) {
        current.endpointError = err.message;
        await writeAccount(current);
      }
      throw err;
    }
  }

  async function resolveUid(endpoint, { force = false } = {}) {
    const name = String(endpoint ?? "").trim();
    if (!name) throw new ApiError(400, "invalid_endpoint", "endpoint is required");
    if (!ENDPOINT_RE.test(name)) {
      throw new ApiError(400, "invalid_endpoint", "endpoint is invalid");
    }

    const current = await loadAccount();
    if (!sessionKey(current)) throw new ApiError(401, "unauthorized", "Sign in first.");

    const local = endpointId();
    if (!desktop && name === local && current.user?.user_id) {
      return {
        endpoint: name,
        uid: current.user.user_id,
        cached: true,
        source: "local",
      };
    }

    if (!force && !desktop) {
      const hit = await cachedUid(name);
      if (hit) {
        return {
          endpoint: name,
          uid: hit.uid ?? null,
          cached: true,
          source: "cache",
          at: Number(hit.at ?? 0) || null,
        };
      }
      const pending = inflight.get(name);
      if (pending) return pending;
    }

    const request = (async () => {
      const result = await srv(`/endpoints/${encodeURIComponent(name)}`, {
        token: sessionKey(current),
        notFoundOk: true,
      });
      const uid = result.body?.uid ?? null;
      // Do not write a lookup made with a session that has since changed.
      if (!desktop && account?.token === current.token) await setCachedUid(name, uid);
      return {
        endpoint: name,
        uid,
        cached: false,
        source: uid ? "srv" : "srv-miss",
      };
    })();

    inflight.set(name, request);
    try {
      return await request;
    } finally {
      inflight.delete(name);
    }
  }

  async function authorize({ endpointId: caller } = {}) {
    const name = String(caller ?? "").trim();
    const current = await loadAccount();
    if (!sessionKey(current) || !current.user?.user_id || !name) return false;
    if (!desktop && name === endpointId()) return true;
    try {
      const { uid } = await resolveUid(name);
      return Boolean(uid) && uid === current.user.user_id && sessionKey(await loadAccount()) === sessionKey(current);
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // endpoint management
  // -------------------------------------------------------------------------

  async function listEndpoints() {
    const current = await loadAccount();
    if (!sessionKey(current)) throw new ApiError(401, "unauthorized", "Sign in first.");
    const result = await srv("/endpoints", { token: sessionKey(current) });
    const rows = Array.isArray(result.body?.endpoints) ? result.body.endpoints : [];
    const local = endpointId();
    return {
      endpoints: rows
        .filter((row) => row && typeof row.endpoint === "string")
        .map((row) => ({
          endpoint: row.endpoint,
          created_at: typeof row.created_at === "string" ? row.created_at : null,
          current: row.endpoint === local,
          registered: row.endpoint === current.endpoint,
        })),
    };
  }

  async function registerEndpoint() {
    const current = await loadAccount();
    if (!sessionKey(current)) throw new ApiError(401, "unauthorized", "Sign in first.");
    await ensureEndpoint(current);
    return state();
  }
  async function deleteEndpoint(value) {
    const target = String(value ?? "").trim();
    if (!ENDPOINT_RE.test(target)) {
      throw new ApiError(400, "invalid_endpoint", "endpoint is invalid");
    }
    const current = await loadAccount();
    if (!sessionKey(current)) throw new ApiError(401, "unauthorized", "Sign in first.");
    if (desktop && target === endpointId()) {
      throw new ApiError(409, "desktop_account", "Sign out of Desktop to remove this device.");
    }

    let status = 200;
    try {
      const result = await srv(`/endpoints/${encodeURIComponent(target)}`, {
        method: "DELETE",
        token: sessionKey(current),
        notFoundOk: true,
      });
      status = result.status;
    } catch (err) {
      if (err.status === 403) {
        throw new ApiError(
          403,
          "not_your_endpoint",
          "That endpoint belongs to another account."
        );
      }
      throw err;
    }

    // A removed endpoint must not keep passing the same-account authorizer
    // from a stale cache entry, and the daemon should stop dialling it.
    await forgetCachedUid(target);
    try {
      await workspaces?.unpinPeer?.(target);
    } catch {}

    if (account?.token === current.token && current.endpoint === target) {
      current.endpoint = null;
      current.endpointUid = null;
      current.endpointRegisteredAt = null;
      current.endpointError = null;
      await writeAccount(current);
    }

    return {
      ...(await state()),
      removed: target,
      local: target === endpointId(),
      deleted: status !== 404,
    };
  }

  // -------------------------------------------------------------------------
  // account workspaces
  //
  // Workspaces live on each endpoint, not on the account. This section is the
  // only place that ties the two together: it asks the account service for the
  // signed-in user's endpoints, then uses the host's *generic* peer primitives
  // to read each endpoint's manifest. Without those primitives (for example a
  // host without the desktop daemon) the account still works and the workspace
  // list simply reports a warning.
  // -------------------------------------------------------------------------

  const MAX_ACCOUNT_DEVICES = 32;
  const WORKSPACE_TITLE_TIMEOUT_MS = 3000;

  function supportsWorkspaces() {
    return Boolean(workspaces && typeof workspaces.peerManifests === "function");
  }

  async function titleFromResponse(response) {
    if (!response?.ok) return null;
    let body = null;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    const title = body?.title ?? body?.name;
    return typeof title === "string" && title.trim() ? title.trim() : null;
  }

  function workspaceEntry(endpoint, workhash, title) {
    const short = String(workhash ?? "").trim().toLowerCase().slice(0, 10);
    if (!short) return null;
    const url =
      typeof workspaces?.urlFor === "function" ? workspaces.urlFor(endpoint, short, "/") : null;
    return {
      workhash: short,
      title: title || short,
      url,
      deepLink: `abpilot://open/${endpoint}/${short}/`,
    };
  }

  // This endpoint's own workspaces come from the daemon route table. Each
  // service names itself in its own `/manifest.json`, which the loopback base
  // URL answers directly.
  async function localWorkspaceEntries(local) {
    if (typeof workspaces?.routes !== "function") return [];
    let routes = [];
    try {
      routes = await workspaces.routes();
    } catch {
      return [];
    }
    const seen = new Set();
    const entries = [];
    for (const route of Array.isArray(routes) ? routes : []) {
      const workdir = String(route?.workdir ?? "").trim().toLowerCase();
      if (!workdir || seen.has(workdir)) continue;
      seen.add(workdir);
      const base = String(route?.base ?? "").trim().replace(/\/+$/, "");
      let title = null;
      if (base) {
        try {
          const response = await fetchImpl(`${base}/manifest.json`, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(WORKSPACE_TITLE_TIMEOUT_MS),
          });
          title = await titleFromResponse(response);
        } catch {
          title = null;
        }
      }
      const entry = workspaceEntry(local, workdir, title);
      if (entry) entries.push(entry);
    }
    return entries;
  }

  // A peer manifest only carries hashes. Titles live in each workspace
  // service's own `/manifest.json`, which the gateway proxies for the endpoint.
  async function remoteWorkspaceEntries(endpoint, items) {
    const list = Array.isArray(items) ? items : [];
    const entries = await Promise.all(
      list.map(async (item) => {
        const workhash = String(item?.workhash ?? "").trim().toLowerCase();
        if (!workhash) return null;
        let title =
          typeof item?.title === "string" && item.title.trim() ? item.title.trim() : null;
        if (!title && typeof workspaces?.fetch === "function") {
          try {
            const response = await workspaces.fetch(`/${endpoint}/${workhash}/manifest.json`, {
              timeout: WORKSPACE_TITLE_TIMEOUT_MS,
            });
            title = await titleFromResponse(response);
          } catch {
            title = null;
          }
        }
        return workspaceEntry(endpoint, workhash, title);
      })
    );
    return entries.filter(Boolean);
  }

  async function listWorkspaces() {
    const current = await loadAccount();
    const local = endpointId();
    const result = {
      signedIn: Boolean(sessionKey(current) && current.user?.user_id),
      user_id: current?.user?.user_id ?? null,
      endpoint: local,
      gateway: typeof workspaces?.url === "function" ? workspaces.url() : null,
      devices: [],
      warning: null,
    };
    if (!result.signedIn) return result;
    if (!supportsWorkspaces()) {
      result.warning =
        "This host cannot reach the ABPilot daemon, so device workspaces are unavailable.";
      return result;
    }

    const devices = new Map();
    if (local) {
      devices.set(local, {
        endpoint: local,
        current: true,
        online: true,
        created_at: null,
        error: null,
        workspaces: await localWorkspaceEntries(local),
      });
    }

    const { endpoints } = await listEndpoints();
    const remotes = endpoints
      .filter((item) => item.endpoint && item.endpoint !== local)
      .slice(0, MAX_ACCOUNT_DEVICES);

    // Pin first so an endpoint that discovery never saw is dialled before its
    // manifest is requested. A failure here is not fatal: the manifest read
    // reports the device as offline.
    for (const item of remotes) {
      try {
        await workspaces.pinPeer?.(item.endpoint);
      } catch {}
    }

    const manifests = await workspaces.peerManifests(remotes.map((item) => item.endpoint));
    for (const item of remotes) {
      const manifest =
        manifests.find(
          (value) => String(value?.endpointId ?? "").toLowerCase() === item.endpoint
        ) ?? null;
      devices.set(item.endpoint, {
        endpoint: item.endpoint,
        current: false,
        online: manifest?.online === true,
        created_at: item.created_at ?? null,
        error: typeof manifest?.error === "string" ? manifest.error : null,
        workspaces: manifest
          ? await remoteWorkspaceEntries(item.endpoint, manifest.workspaces)
          : [],
      });
    }

    result.devices = Array.from(devices.values()).sort(
      (a, b) =>
        Number(b.current) - Number(a.current) ||
        Number(b.online) - Number(a.online) ||
        a.endpoint.localeCompare(b.endpoint)
    );
    return result;
  }

  // -------------------------------------------------------------------------
  // AI-facing read-only views
  // -------------------------------------------------------------------------

  // Compact account + local endpoint snapshot for an agent. Never includes the
  // token or the auth server URL, and reports signed-out as a normal value
  // instead of an error so one request is enough to decide what to do.
  async function aiAccount() {
    const current = await loadAccount();
    const local = endpointId();
    return {
      signedIn: Boolean(sessionKey(current) && current.user?.user_id),
      user: current?.user?.user_id
        ? {
            user_id: current.user.user_id,
            email: current.user.email ?? null,
          }
        : null,
      expiresAt: current?.expiresAt ?? null,
      endpoint: {
        local,
        name: current?.endpoint ?? null,
        registered: Boolean(
          local && current?.endpoint === local && (desktop || current?.endpointRegisteredAt)
        ),
        uid: current?.endpointUid ?? null,
        registeredAt: current?.endpointRegisteredAt ?? null,
      },
    };
  }

  // The signed-in account's endpoints as a flat list. Signed-out callers get an
  // empty list rather than a 401 so an agent can answer "no endpoints".
  async function aiEndpoints() {
    const current = await loadAccount();
    if (!sessionKey(current) || !current.user?.user_id) {
      return { signedIn: false, user_id: null, endpoints: [] };
    }
    const list = await listEndpoints();
    return {
      signedIn: true,
      user_id: current.user.user_id,
      endpoints: list.endpoints,
    };
  }

  // The signed-in account's devices plus the workspaces each one advertises.
  // Same shape as the UI endpoint so an agent and the account page agree.
  async function aiWorkspaces() {
    return listWorkspaces();
  }

  // -------------------------------------------------------------------------
  // login / logout
  // -------------------------------------------------------------------------

  async function requestCode(email) {
    standaloneOnly();
    const address = normalizeEmail(email);
    if (!EMAIL_RE.test(address)) {
      throw new ApiError(400, "invalid_email", "Enter a valid email address.");
    }
    await srv("/auth/request-code", { method: "POST", body: { email: address } });
    return { ok: true, email: address };
  }

  async function verifyCode(email, code) {
    standaloneOnly();
    const address = normalizeEmail(email);
    const value = String(code ?? "").trim();
    if (!EMAIL_RE.test(address)) {
      throw new ApiError(400, "invalid_email", "Enter a valid email address.");
    }
    if (!value) {
      throw new ApiError(400, "invalid_request", "Enter the code from your email.");
    }

    const result = await srv("/auth/verify-code", {
      method: "POST",
      body: { email: address, code: value },
    });
    const body = result.body ?? {};
    const user = normalizeUser(body.user);
    if (!body.token || !user) {
      throw new ApiError(502, "invalid_response", "The auth service returned no session.");
    }

    // Switching accounts on one endpoint: release the old registration first,
    // otherwise the new account would collide with it.
    const previous = await loadAccount();
    if (previous?.token && previous.endpoint) {
      try {
        await srv(`/endpoints/${encodeURIComponent(previous.endpoint)}`, {
          method: "DELETE",
          token: previous.token,
          notFoundOk: true,
        });
      } catch {}
    }
    await clearSession();

    const obtained = Date.now();
    const expiresIn = Number(body.expires_in);
    const next = {
      token: body.token,
      tokenType: body.token_type ?? "Bearer",
      user,
      obtainedAt: new Date(obtained).toISOString(),
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(obtained + expiresIn * 1000).toISOString()
        : null,
      endpoint: null,
      endpointUid: null,
      endpointRegisteredAt: null,
      endpointError: null,
    };
    await writeAccount(next);
    syncAuthUser();

    let endpointWarning = null;
    try {
      await ensureEndpoint(next);
    } catch (err) {
      if (err.status === 401) {
        await clearSession();
        throw err;
      }
      endpointWarning = err.message;
    }

    return { ...(await state()), warning: endpointWarning };
  }

  async function signOut() {
    const current = await loadAccount();
    if (desktop) {
      if (current) {
        const result = await desktop.request({ action: "logout", sessionKey: current.desktopSession });
        if (result.status !== 200) throw new ApiError(409, "session_changed", "The Desktop session changed.");
      }
      return { ...(await state()), endpointRemoved: !!current };
    }
    let endpointRemoved = false;
    let message = null;

    if (current?.token && current.endpoint) {
      try {
        await srv(`/endpoints/${encodeURIComponent(current.endpoint)}`, {
          method: "DELETE",
          token: current.token,
          notFoundOk: true,
        });
        endpointRemoved = true;
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          // The registry no longer accepts the token; the local session still
          // has to go, but the endpoint entry may remain on the server.
          message = "The session was already invalid; the endpoint was not removed.";
        } else {
          message = `Endpoint removal failed: ${err.message}`;
        }
      }
    }

    await clearSession();
    return { ...(await state()), endpointRemoved, message };
  }

  async function refresh() {
    if (desktop) return state();
    const current = await loadAccount();
    if (!current?.token) return state();
    try {
      const result = await srv("/auth/me", { token: current.token });
      if (account?.token !== current.token) return state();
      const user = normalizeUser(result.body?.user);
      if (user) current.user = user;
      current.checkedAt = new Date().toISOString();
      current.error = null;
      await writeAccount(current);
      syncAuthUser();
      try {
        await ensureEndpoint(current);
      } catch (err) {
        if (err.status === 401 && account?.token === current.token) {
          await clearSession();
          return state();
        }
      }
    } catch (err) {
      if (account?.token !== current.token) return state();
      if (err.status === 401) {
        await clearSession();
      } else {
        current.error = err.message;
        await writeAccount(current);
      }
    }
    return state();
  }

  async function restore() {
    if (desktop) {
      auth?.clear();
      try { await loadAccount(); } catch { /* retry on the next request */ }
      return;
    }
    await loadConfig();
    const current = await loadAccount();
    if (current?.token) {
      syncAuthUser();
      // Revalidate in the background so a slow auth service does not delay UI
      // startup. The cached account keeps the sidebar useful while offline.
      void refresh().catch(() => {});
    }
    return state();
  }

  async function state() {
    await loadConfig();
    const current = await loadAccount();
    const local = endpointId();
    const external = externalStatus();
    const cache = await readCache();
    return {
      desktopManaged: !!desktop,
      authServer: desktop ? { custom: false } : await authServer(),
      signedIn: Boolean(sessionKey(current) && current.user?.user_id),
      user: current?.user ?? null,
      name: displayName(current?.user),
      endpoint: {
        local,
        name: current?.endpoint ?? null,
        registered: Boolean(
          local && current?.endpoint === local && (desktop || current?.endpointRegisteredAt)
        ),
        uid: current?.endpointUid ?? null,
        registeredAt: current?.endpointRegisteredAt ?? null,
        error: current?.endpointError ?? null,
      },
      external: external
        ? {
            available: external.available ?? null,
            enabled: external.enabled === true,
            url: external.url ?? null,
          }
        : null,
      cache: {
        entries: Object.keys(cache.endpoints).length,
        updatedAt: cache.updatedAt || null,
      },
      expiresAt: current?.expiresAt ?? null,
      checkedAt: current?.checkedAt ?? null,
      error: current?.error ?? null,
    };
  }

  return {
    permissionAccount: loadAccount,
    invite: async (email) => {
      const normalized = normalizeEmail(email);
      if (!EMAIL_RE.test(normalized)) throw new ApiError(400, "invalid_email", "Enter a valid email address.");
      const current = await loadAccount();
      if (!sessionKey(current)) throw new ApiError(401, "unauthorized", "Sign in first.");
      try {
        return (await srv("/invitations", {
          method: "POST", token: sessionKey(current), body: { email: normalized },
        })).body;
      } catch (err) {
        // srv preserves a reserved UID even when this inviter is rate-limited.
        if (err.status === 429 && err.uid) return { uid: err.uid, sent: false };
        throw err;
      }
    },
    authServer,
    setAuthUrl,
    resetAuthUrl,
    requestCode,
    verifyCode,
    signOut,
    refresh,
    restore,
    state,
    resolveUid,
    authorize,
    ensureEndpoint,
    listEndpoints,
    registerEndpoint,
    deleteEndpoint,
    aiAccount,
    aiEndpoints,
    aiWorkspaces,
    listWorkspaces,
  };
}
