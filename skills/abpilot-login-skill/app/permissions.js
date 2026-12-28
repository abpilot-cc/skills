import { createHash } from "node:crypto";
import { ApiError, sessionKey } from "./service.js";

const LEVELS = ["none", "read", "write"];
const validName = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(value);

// Account sessions are shared; grants are not. Both workspace and owner are
// part of the key so switching accounts never inherits another owner's grants.
export function createPermissions({ store, workspace, account, resolveUid, invite, verifyIdentity }) {
  const hash = createHash("sha256").update(workspace).digest("hex");
  let queue = Promise.resolve();
  async function context() {
    const current = await account();
    if (!sessionKey(current) || !current.user?.user_id ||
        (current.expiresAt && Date.parse(current.expiresAt) <= Date.now())) {
      throw new ApiError(401, "sign_in_required", "Sign in first.");
    }
    const key = `permissions:${hash}:${current.user.user_id}`;
    const saved = await store.get(key);
    return {
      current, key,
      data: saved ?? { roles: { admin: {}, anonymous: {} }, users: {} },
    };
  }
  function mutate(fn) {
    const result = queue.then(async () => {
      const ctx = await context();
      const data = structuredClone(ctx.data);
      const extra = await fn(data, ctx.current);
      await store.set(ctx.key, data);
      return { ...data, ...extra, owner: ctx.current.user.user_id };
    });
    queue = result.catch(() => {});
    return result;
  }
  async function list() {
    const { data, current } = await context();
    return { ...data, owner: current.user.user_id };
  }
  function validateRoles(data, roles) {
    if (!Array.isArray(roles) || roles.some((name) => !Object.hasOwn(data.roles, name))) {
      throw new ApiError(400, "invalid_roles", "Select existing roles.");
    }
    return [...new Set(roles)];
  }
  async function saveRole(name, permissions) {
    if (!validName(name) || !permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
      throw new ApiError(400, "invalid_role", "A role name and skill permissions are required.");
    }
    if (name === "admin") throw new ApiError(400, "builtin_role", "Admin always has full access.");
    const grants = Object.create(null);
    for (const [skill, level] of Object.entries(permissions)) {
      if (!validName(skill) || !LEVELS.includes(level)) {
        throw new ApiError(400, "invalid_permission", "Use none, read, or write for each skill app.");
      }
      grants[skill] = level;
    }
    return mutate((data) => { data.roles[name] = grants; });
  }
  async function deleteRole(name) {
    if (name === "admin" || name === "anonymous") {
      throw new ApiError(400, "builtin_role", "Built-in roles cannot be removed.");
    }
    return mutate((data) => {
      delete data.roles[name];
      for (const user of Object.values(data.users)) user.roles = user.roles.filter((role) => role !== name);
    });
  }
  async function assign(uid, roles) {
    if (typeof uid !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(uid)) {
      throw new ApiError(400, "invalid_uid", "A user UID is required.");
    }
    return mutate((data) => {
      data.users[uid] = { ...data.users[uid], roles: validateRoles(data, roles) };
    });
  }
  async function inviteUser(email, roles) {
    // Validate before sending mail. Serializing also prevents lost role edits.
    return mutate(async (data) => {
      const selected = validateRoles(data, roles);
      const result = await invite(email);
      if (!result.uid) throw new ApiError(502, "invalid_response", "The invitation did not return a UID.");
      const nickname = result.nickname || data.users[result.uid]?.nickname;
      data.users[result.uid] = {
        email: String(email).trim().toLowerCase(), ...(nickname ? { nickname } : {}), roles: selected,
      };
      return { invitation: result };
    });
  }
  async function resolve({ endpointId, skillApp, path, identity } = {}) {
    const denied = { endpointId, skillApp: skillApp ?? null, uid: null, roles: [], permission: "none", admin: false, chat: false };
    try {
      const { current, data } = await context();
      // A gateway identity assertion is signed by the account service, bound to
      // the transport-authenticated caller endpoint and short-lived, so its uid
      // is authoritative without a registry lookup. Older clients send none;
      // fall back to the endpoint -> uid registry for them.
      let uid = null;
      if (identity && typeof verifyIdentity === "function") {
        const claims = await verifyIdentity(String(identity), endpointId);
        if (claims?.sub) uid = claims.sub;
      }
      if (!uid) {
        // An account-change notification arrives precisely when a caller's uid
        // may have just changed, so a cached lookup can deny the delivery that
        // would have fixed the cache. Re-resolve the sender for that route.
        //
        // Every fallback revalidates too, not just an identity-less one: a
        // device that signed out removes its registry entry without notifying
        // this host, so a cached positive mapping must not keep admitting it.
        // Keying this only on the presence of the header would let a caller
        // send a bogus assertion to keep the stale entry. A still-fresh negative
        // result and an in-flight lookup are reused, so an unknown or
        // signed-out peer cannot drive one auth-service request per asset.
        ({ uid } = await resolveUid(endpointId, {
          force: path === "/api/notifications",
          revalidate: true,
        }));
      }
      if (!uid) return denied;
      if (sessionKey(await account()) !== sessionKey(current)) return denied;
      const roles = uid === current.user.user_id
        ? ["admin"]
        : data.users[uid]?.roles?.length ? data.users[uid].roles : ["anonymous"];
      const admin = roles.includes("admin");
      // A specific skill ranks that skill only. The shell (no skill app) ranks
      // the caller's best grant so a signed-in user who can read one skill still
      // opens the workspace, while an account with no grant at all is denied.
      const rank = admin
        ? 2
        : skillApp
          ? Math.max(0, ...roles.map((role) =>
              LEVELS.indexOf(data.roles[role]?.[skillApp] ?? "none")))
          : Math.max(0, ...roles
              .flatMap((role) => Object.values(data.roles[role] ?? {}))
              .map((level) => LEVELS.indexOf(level)));
      const { email, nickname } = (uid === current.user.user_id ? current.user : data.users[uid]) ?? {};
      return { ...denied, uid, ...(email ? { email } : {}), ...(nickname ? { nickname } : {}),
        roles, admin, chat: admin, permission: LEVELS[rank] };
    } catch {
      return denied;
    }
  }
  return { list, saveRole, deleteRole, assign, inviteUser, resolve };
}
