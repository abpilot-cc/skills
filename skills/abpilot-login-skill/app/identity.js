// Gateway identity assertions.
//
// A peer that opens a workspace presents a short-lived Ed25519 JWT issued by
// the account service. The token names the caller's uid (`sub`) and the iroh
// endpoint it was issued for (`ep`). The daemon injects the transport-
// authenticated peer as `x-abpilot-endpoint-id`, so the host can verify the
// signature offline and trust `sub` without asking the endpoint registry.
//
// The master session token never crosses the gateway: only this scoped
// assertion does, it expires in minutes, and it is bound to one endpoint.

import { createPublicKey, verify as verifySignature } from "node:crypto";

export const IDENTITY_ALG = "EdDSA";
export const IDENTITY_AUDIENCE = "abpilot-gateway";
export const IDENTITY_SCOPE = "gateway";
const MAX_CLOCK_SKEW_SECONDS = 60;

function decodeSegment(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// Turn a JWKS document into `kid -> KeyObject`, or a single raw/PEM key into a
// `*` entry (the environment override has no kid).
export function keysFromJwks(body) {
  const keys = new Map();
  const list = Array.isArray(body?.keys) ? body.keys : [];
  for (const item of list) {
    if (!item || item.kty !== "OKP" || item.crv !== "Ed25519" || typeof item.x !== "string") {
      continue;
    }
    try {
      keys.set(
        typeof item.kid === "string" ? item.kid : "*",
        createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: item.x }, format: "jwk" })
      );
    } catch {
      // A malformed key is skipped; the rest of the document still works.
    }
  }
  return keys;
}

export function keyFromValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return new Map();
  try {
    // Accept a raw base64url 32-byte public key or a PEM document.
    const key = raw.includes("-----BEGIN")
      ? createPublicKey(raw)
      : createPublicKey({
          key: {
            kty: "OKP",
            crv: "Ed25519",
            x: raw.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
          },
          format: "jwk",
        });
    return new Map([["*", key]]);
  } catch {
    return new Map();
  }
}

function selectKey(keys, kid) {
  if (!keys || keys.size === 0) return null;
  if (typeof kid === "string" && keys.has(kid)) return keys.get(kid);
  if (keys.has("*")) return keys.get("*");
  if (keys.size === 1) return keys.values().next().value;
  return null;
}

/**
 * Verify one gateway assertion. Returns its claims, or null.
 *
 * `keys` is the map from [`keysFromJwks`]; `endpointId` is the trusted caller
 * endpoint (never a client-supplied value); `issuer` is optional.
 */
export function verifyIdentityToken(token, { keys, endpointId, issuer = null, now = Date.now() } = {}) {
  const value = String(token ?? "").trim();
  if (!value || value.length > 8192) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const header = decodeSegment(parts[0]);
  const claims = decodeSegment(parts[1]);
  if (!header || !claims) return null;
  if (header.alg !== IDENTITY_ALG) return null;

  const key = selectKey(keys, header.kid);
  if (!key) return null;

  let ok = false;
  try {
    ok = verifySignature(
      null,
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], "base64url")
    );
  } catch {
    ok = false;
  }
  if (!ok) return null;

  if (claims.scope !== IDENTITY_SCOPE) return null;
  if (claims.aud !== IDENTITY_AUDIENCE) return null;
  if (issuer && claims.iss !== issuer) return null;
  if (typeof claims.sub !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(claims.sub)) {
    return null;
  }
  if (typeof claims.ep !== "string" || !endpointId || claims.ep !== endpointId) return null;

  const seconds = Math.floor(now / 1000);
  if (!Number.isFinite(claims.exp) || claims.exp <= seconds) return null;
  if (Number.isFinite(claims.iat) && claims.iat > seconds + MAX_CLOCK_SKEW_SECONDS) return null;

  return claims;
}
