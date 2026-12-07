import assert from "node:assert/strict";
import test from "node:test";
import { discoverLogin } from "../web/src/lib/device-login.ts";

test("iframe sign-in uses the mobile WebView bridge before local Desktop discovery", async t => {
  const profile = { id: "mobile" };
  const bridge = { login: async () => profile, getLoginUser: async () => null };
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  globalThis.window = { parent: { ABPILOT: bridge } };
  globalThis.location = new URL("http://127.0.0.1:12345/peer/workspace/skill/iframe/");
  assert.deepEqual(await (await discoverLogin({ session: assert.fail })).login(), profile);
  globalThis.window.parent = {};
  globalThis.location = new URL("https://workspace.example/skill/iframe/");
  assert.equal(await discoverLogin({ session: assert.fail }), null);
});

test("direct iframe Desktop login stays at the browser gateway and handles cancellation", async t => {
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  globalThis.window = { parent: {} };
  globalThis.location = new URL("http://localhost:54321/peer/workspace/skill/iframe/");
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url.href, init]);
    return Response.json({ desktop: true, user: null, ready: true, open: false });
  });
  const bridge = await discoverLogin();
  assert.equal(await bridge.login(), null);
  const posts = calls.filter(([, init]) => init.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0][0], "http://localhost:54321/auth/login");
  assert.equal(posts[0][1].headers["X-ABPilot-Client"], "cli-ui");
  assert.ok(calls.every(([url]) => url.startsWith("http://localhost:54321/auth/")));
});
