import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";

import { keysFromJwks, verifyIdentityToken } from "../app/identity.js";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const jwk = publicKey.export({ format: "jwk" });
const keys = keysFromJwks({ keys: [{ ...jwk, kid: "kid-1" }] });

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function token(claims, { kid = "kid-1", mutate = null } = {}) {
  const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid }));
  const payload = b64url(JSON.stringify(claims));
  const input = `${header}.${payload}`;
  const signature = sign(null, Buffer.from(input), privateKey).toString("base64url");
  return mutate ? mutate(`${input}.${signature}`, input) : `${input}.${signature}`;
}

function claims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: "usr_abc",
    ep: "peer-endpoint",
    aud: "abpilot-gateway",
    scope: "gateway",
    iss: "cc_abpilot",
    iat: now,
    exp: now + 300,
    ...overrides,
  };
}

test("a well-formed assertion verifies and exposes the uid", () => {
  const result = verifyIdentityToken(token(claims()), {
    keys,
    endpointId: "peer-endpoint",
    issuer: "cc_abpilot",
  });
  assert.equal(result.sub, "usr_abc");
});

test("signature, endpoint binding, audience, scope, expiry and issuer are enforced", () => {
  const options = { keys, endpointId: "peer-endpoint", issuer: "cc_abpilot" };
  assert.equal(verifyIdentityToken(token(claims()), options).sub, "usr_abc");

  // Different endpoint than the transport-authenticated caller.
  assert.equal(
    verifyIdentityToken(token(claims()), { ...options, endpointId: "other-endpoint" }),
    null
  );
  // Expired.
  assert.equal(
    verifyIdentityToken(token(claims({ exp: Math.floor(Date.now() / 1000) - 1 })), options),
    null
  );
  // Wrong audience/scope.
  assert.equal(verifyIdentityToken(token(claims({ aud: "elsewhere" })), options), null);
  assert.equal(verifyIdentityToken(token(claims({ scope: "session" })), options), null);
  // Wrong issuer.
  assert.equal(verifyIdentityToken(token(claims()), { ...options, issuer: "other" }), null);
  // Tampered payload.
  const tampered = token(claims(), {
    mutate: (value) => {
      const [header, , signature] = value.split(".");
      return `${header}.${b64url(JSON.stringify(claims({ sub: "usr_evil" })))}.${signature}`;
    },
  });
  assert.equal(verifyIdentityToken(tampered, options), null);
  // Missing/garbage input.
  assert.equal(verifyIdentityToken("", options), null);
  assert.equal(verifyIdentityToken("a.b.c", options), null);
});

test("an unknown kid with several keys is rejected instead of guessing", () => {
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  const many = keysFromJwks({
    keys: [
      { ...jwk, kid: "kid-1" },
      { ...other, kid: "kid-2" },
    ],
  });
  assert.equal(
    verifyIdentityToken(token(claims(), { kid: "missing" }), {
      keys: many,
      endpointId: "peer-endpoint",
    }),
    null
  );
});
