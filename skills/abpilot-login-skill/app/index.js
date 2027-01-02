import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { ApiError, createAccountService, sessionKey } from "./service.js";
import { createPermissions } from "./permissions.js";

const MAX_BODY_BYTES = 64 * 1024;

// The UI host exposes its shared store to skill apps. Keep a memory fallback so
// an older host still shows the UI (without persistence) instead of failing to
// initialize the whole skill.
function createMemoryStore() {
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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ApiError(413, "payload_too_large", "Request body is too large."));
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on("end", () => {
      if (!data) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new ApiError(400, "invalid_request", "Request body must be JSON."));
      }
    });
    req.on("error", reject);
  });
}

function requireJson(req) {
  const type = String(req.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") {
    throw new ApiError(415, "unsupported_media_type", "Content-Type must be application/json.");
  }
}

function isLocalRequest(req) {
  return !req.get("x-abpilot-endpoint-id") && !req.get("x-abpilot-daemon");
}

// Mutating account actions are host-only even when an external peer was
// accepted by the same-account authorizer: otherwise a remote caller could sign
// the host out, delete its endpoint, or trigger verification emails.
function requireLocal(req) {
  if (!isLocalRequest(req)) {
    throw new ApiError(403, "local_only", "This account action can only be run on the host.");
  }
}

function route(handler) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const result = await handler(req, res);
      if (result !== undefined && !res.headersSent) res.json(result);
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 500;
      if (res.headersSent) return;
      res.status(status).json({
        error: err?.code ?? "internal_error",
        message: err?.message ?? String(err),
      });
    }
  };
}

export default async function init(app, ctx) {
  const store = ctx.store ?? createMemoryStore();
  if (!ctx.store) {
    console.warn(
      "[abpilot-login-skill] ctx.store is unavailable; the session will not survive a restart"
    );
  }

  const endpointId = () =>
    typeof ctx.gateway?.endpointId === "function" ? ctx.gateway.endpointId() : null;

  // The host's generic peer primitives. Nothing here is account-specific: the
  // daemon only knows "read that endpoint's manifest" / "pin that endpoint".
  // Older hosts may not expose them, and the account still works.
  const gatewayHost = ctx.gateway ?? null;
  const workspaces = gatewayHost
    ? {
        url: () => gatewayHost.url?.() ?? null,
        routes: () => gatewayHost.routes?.() ?? [],
        peerManifests: (labels, options) =>
          gatewayHost.peerManifests?.(labels, options) ?? Promise.resolve([]),
        pinPeer: (label) => gatewayHost.pinPeer?.(label) ?? Promise.resolve(null),
        unpinPeer: (label) => gatewayHost.unpinPeer?.(label) ?? Promise.resolve(null),
        fetch: (path, init) => gatewayHost.fetch?.(path, init),
        urlFor: (endpoint, workhash, suffix) =>
          gatewayHost.urlFor?.(endpoint, workhash, suffix) ?? null,
      }
    : null;

  let desktopAccount = ctx.desktopAccount?.available() ? ctx.desktopAccount : null;
  if (desktopAccount) {
    try { await desktopAccount.session(); }
    catch (error) {
      // An older Desktop has browser sign-in but no workspace account broker.
      // Transient failures must not reactivate an old workspace credential.
      if (error.status === 404) desktopAccount = null;
    }
  }
  const service = createAccountService({
    desktopAccount,
    store,
    auth: app.auth,
    endpointId,
    workspaces,
    externalStatus: () => (typeof ctx.external?.status === "function" ? ctx.external.status() : null),
    authUrl: process.env.ABPILOT_AUTH_URL,
  });
  const permissions = createPermissions({
    store,
    workspace: realpathSync(ctx.cwd ?? ctx.appDir),
    account: service.permissionAccount,
    resolveUid: service.resolveUid,
    verifyIdentity: service.verifyIdentity,
    invite: service.invite,
  });
  ctx.external?.permissions?.((input) => permissions.resolve(input));

  // Account-change notifications are a best-effort legacy hint. A peer's uid is
  // now established by the signed gateway identity assertion, so a missing
  // notification cannot deny access; a local one just revalidates this
  // endpoint's own session.
  if (typeof ctx.notifications?.subscribe === "function") {
    ctx.notifications.subscribe("account", async (message) => {
      if (!message || message.type !== "account") return;
      try {
        await service.applyAccountChange({ source: message.source });
      } catch {
        // A notification is best effort; the next request revalidates anyway.
      }
    });
  }

  // Workspace grants may be managed by another device of the owner account,
  // but never by an invited admin. Revalidate endpoint ownership for these
  // sensitive operations rather than trusting an owner flag or cached UID.
  async function requirePermissionsManager(req) {
    if (isLocalRequest(req)) return;
    try {
      const current = await service.permissionAccount();
      const caller = String(req.get("x-abpilot-endpoint-id") ?? "").trim();
      if (sessionKey(current) && current.user?.user_id && caller &&
          (!current.expiresAt || Date.parse(current.expiresAt) > Date.now())) {
        const { uid } = await service.resolveUid(caller, { force: true });
        const latest = await service.permissionAccount();
        if (uid === current.user.user_id && sessionKey(latest) === sessionKey(current)) return;
      }
    } catch {
      // Unknown devices, unavailable auth service and invalid sessions deny.
    }
    throw new ApiError(403, "owner_required", "Only the workspace owner's account can manage permissions.");
  }

  app.auth.require({ login: "/#/login", logout: "/" });
  app.auth.onLogout(async () => {
    await service.signOut();
  });

  // Account APIs are local-only unless the host's external authorizer accepted
  // the caller as the same account. Static assets stay public so an accepted
  // peer can load the iframe; every `/api/*` route needs a decision.
  app.use((req, res, next) => {
    if (isLocalRequest(req) || req.abpilotOwner === true) return next();
    if (!req.path.startsWith("/api/")) return next();
    res.status(403).json({
      error: "external_denied",
      message: "Account APIs are local-only. Enable external access to skill apps on the host first.",
    });
  });

  if (typeof ctx.external?.authorize === "function") {
    // Same-account endpoints (including this endpoint reached through the
    // loopback gateway) may use the whole workspace. Other peers stay subject
    // to the host's normal external policy.
    ctx.external.authorize(({ endpointId: caller, identity }) =>
      service.authorize({ endpointId: caller, identity })
    );
  }

  // A device that is not admitted yet gets this skill's sign-in screen instead
  // of the host's 403 page. The page raises the app login through the WebView
  // bridge (`ABPILOT.login`), which registers the caller's endpoint, so the
  // host's authorizer admits it on the next load. The gate answers on the
  // requested path: a redirect would drop the daemon's workspace prefix.
  //
  // The host marks an authenticated caller in `req.abpilotPermission`, so the
  // gate can tell two very different states apart:
  //   - no uid: this device is not signed in / not registered -> sign-in page
  //   - uid but no grant: signed in with the wrong account or missing role ->
  //     a no-permission page that does not keep prompting for sign-in.
  if (typeof ctx.external?.gate === "function") {
    const signInFile = join(ctx.appDir, "gate.html");
    const deniedFile = join(ctx.appDir, "denied.html");
    ctx.external.gate(async (req, res) => {
      let authenticated = Boolean(req?.abpilotPermission?.uid);
      // Older hosts do not attach the provider decision; resolve once so the
      // page still reflects "signed in but not allowed" instead of looping the
      // visitor through sign-in.
      if (!authenticated && req?.abpilotPermission === undefined) {
        const caller = String(req?.get?.("x-abpilot-endpoint-id") ?? "").trim();
        if (caller) {
          try {
            const result = await permissions.resolve({
              endpointId: caller,
              skillApp: null,
              path: String(req?.path ?? "/"),
              method: String(req?.method ?? "GET").toUpperCase(),
              identity: String(req?.get?.("x-abpilot-identity") ?? "").trim() || null,
            });
            authenticated = Boolean(result.uid);
          } catch {}
        }
      }
      const page = authenticated && existsSync(deniedFile) ? deniedFile : signInFile;
      if (!existsSync(page)) return false;
      res.setHeader("Cache-Control", "no-store");
      // Skill apps installed in a workspace live under `.agents/...`; Express
      // treats those dot segments as private files unless dotfiles are allowed.
      res.sendFile(page, { dotfiles: "allow" });
      return true;
    });
  }

  // Serve the SPA for in-iframe routes such as /<name>/iframe/login without
  // touching asset requests. Express.static runs first and falls through here
  // only when no file matches.
  const indexFile = join(ctx.appDir, "index.html");
  app.use("/iframe", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const last = String(req.path.split("/").pop() ?? "");
    if (last.includes(".") || !existsSync(indexFile)) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexFile, { dotfiles: "allow" });
  });

  app.get(
    "/api/state",
    route(async (req) => {
      const local = isLocalRequest(req);
      return { ...(await service.state()), canEditNickname: local, localDesktopLogin: !!desktopAccount && local };
    })
  );

  app.put("/api/nickname", route(async (req) => {
    requireLocal(req);
    requireJson(req);
    const body = await readJsonBody(req);
    return service.updateNickname(body?.nickname);
  }));

  // Direct loopback workspace pages aren't served by the browser gateway.
  // Only those local clients may open *this* Desktop's login window.
  if (desktopAccount) {
    app.post("/api/login/desktop", route(async (req) => {
      requireLocal(req);
      requireJson(req);
      await desktopAccount.request({ action: "login" });
      return { ok: true };
    }));
    app.get("/api/login/desktop", route(async (req) => {
      requireLocal(req);
      const { user, ready, open } = await desktopAccount.session();
      return { user, ready, open };
    }));
  }

  // Only the host or another verified device of the owner may manage grants.
  app.get("/api/permissions", route(async (req) => {
    await requirePermissionsManager(req);
    return { ...(await permissions.list()), skills: ctx.external?.skills?.() ?? [] };
  }));
  app.put("/api/roles/:name", route(async (req) => {
    await requirePermissionsManager(req);
    requireJson(req);
    return permissions.saveRole(req.params.name, (await readJsonBody(req)).permissions);
  }));
  app.delete("/api/roles/:name", route(async (req) => {
    await requirePermissionsManager(req);
    return permissions.deleteRole(req.params.name);
  }));
  app.put("/api/users/:uid/roles", route(async (req) => {
    await requirePermissionsManager(req);
    requireJson(req);
    return permissions.assign(req.params.uid, (await readJsonBody(req)).roles);
  }));
  app.post("/api/invitations", route(async (req) => {
    await requirePermissionsManager(req);
    requireJson(req);
    const body = await readJsonBody(req);
    return permissions.inviteUser(body.email, body.roles);
  }));

  // Read-only, compact views for AI/agent callers. `account` answers "who is
  // signed in and which endpoint is this"; `endpoints` lists the account's
  // endpoints. Neither returns the token or the auth server URL, and both use
  // a normal JSON body for the signed-out state.
  app.get(
    "/api/ai/account",
    route(async () => service.aiAccount())
  );

  app.get(
    "/api/ai/endpoints",
    route(async () => service.aiEndpoints())
  );

  app.get(
    "/api/ai/workspaces",
    route(async () => service.aiWorkspaces())
  );

  // Workspaces are per endpoint. This view joins the account's endpoint list
  // with each endpoint's own manifest through the host's generic peer APIs.
  app.get(
    "/api/workspaces",
    route(async () => service.listWorkspaces())
  );

  app.post(
    "/api/refresh",
    route(async (req) => {
      requireLocal(req);
      return service.refresh();
    })
  );

  // Maintenance for the permissions page: drop the endpoint -> uid cache so the
  // next permission check re-reads the auth service. The owner may do this from
  // any of the account's devices, like the grant edits above; it never signs out
  // and never changes the granted roles themselves.
  app.post(
    "/api/cache/clear",
    route(async (req) => {
      await requirePermissionsManager(req);
      return service.clearPermissionCache();
    })
  );

  app.post(
    "/api/login/request-code",
    route(async (req) => {
      requireLocal(req);
      requireJson(req);
      const body = await readJsonBody(req);
      return service.requestCode(body?.email);
    })
  );

  app.post(
    "/api/login/verify",
    route(async (req) => {
      requireLocal(req);
      requireJson(req);
      const body = await readJsonBody(req);
      return service.verifyCode(body?.email, body?.code);
    })
  );

  app.post(
    "/api/logout",
    route(async (req) => {
      requireLocal(req);
      return service.signOut();
    })
  );

  // Manage the endpoints registered to the signed-in account: list them,
  // register this one again after removal, or delete a stale device.
  app.get(
    "/api/endpoints",
    route(async () => service.listEndpoints())
  );

  app.post(
    "/api/endpoints",
    route(async (req) => {
      requireLocal(req);
      return service.registerEndpoint();
    })
  );

  app.delete(
    "/api/endpoints/:endpoint",
    route(async (req) => {
      requireLocal(req);
      return service.deleteEndpoint(req.params.endpoint);
    })
  );

  // Resolve any endpoint to its owner uid. This is the shared helper behind
  // the external authorizer and is also useful to other skill apps.
  app.get(
    "/api/endpoints/:endpoint",
    route(async (req) => {
      const result = await service.resolveUid(req.params.endpoint, {
        force: String(req.query?.force ?? "") === "1",
      });
      return result;
    })
  );

  // The auth service address stays on the server: the UI only learns whether
  // the default one or a custom override is in use.
  app.get(
    "/api/config",
    route(async () => service.authServer())
  );

  app.post(
    "/api/config",
    route(async (req) => {
      requireLocal(req);
      requireJson(req);
      const body = await readJsonBody(req);
      if (body?.reset === true) return service.resetAuthUrl();
      return service.setAuthUrl(body?.authUrl);
    })
  );

  app.reg({
    title: "Account",
    icon: "user",
    description: "Email sign-in, endpoint registration, and same-account access",
    url: "/",
  });

  await service.restore();
}
