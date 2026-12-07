import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const html = readFileSync(new URL("../app/gate.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

async function gate({ cancel = false, hostname = "127.0.0.1", native = null, restoring = false, click = true } = {}) {
  const calls = [];
  const elements = new Map();
  const storage = new Map();
  let reads = 0;
  let reloads = 0;
  const user = { id: "owner", name: "Owner", email: "owner@example.com" };
  const context = {
    window: { ABPILOT: native },
    location: { hostname, origin: `http://${hostname}:25345`, pathname: "/peer/workspace/nested/", reload() { reloads++; } },
    document: { getElementById(id) { if (!elements.has(id)) elements.set(id, {}); return elements.get(id); } },
    sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    URL, AbortSignal, Promise, Date,
    setTimeout: (fn) => { queueMicrotask(fn); },
    fetch: async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/auth/login")) return { ok: true };
      reads++;
      const complete = reads >= 4 + (restoring ? 2 : 0);
      return {
        ok: true, headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ desktop: true, user: complete && !cancel ? user : null, open: !complete, revision: complete ? 1 : 0, ready: !(restoring && reads <= 2) }),
      };
    },
  };
  await runInNewContext(script, context);
  await new Promise(setImmediate);
  // The page now waits for an explicit click instead of opening the native
  // login sheet by itself. Tests that exercise the flow click the action.
  if (click && typeof elements.get("action")?.onclick === "function") {
    elements.get("action").onclick();
    await new Promise(setImmediate);
  }
  return { calls, reloads, elements, storage };
}

test("desktop gate waits for a click instead of opening login on load", async () => {
  const result = await gate({ click: false });
  assert.equal(result.calls.filter(({ options }) => options.method === "POST").length, 0);
  assert.equal(result.reloads, 0);
  assert.equal(result.elements.get("action").textContent, "Sign in");
  assert.equal(result.elements.get("action").hidden, false);
});

test("desktop gate opens the browser's gateway login, then reloads the intact workspace path", async () => {
  const result = await gate();
  assert.equal(result.reloads, 1);
  const post = result.calls.find(({ options }) => options.method === "POST");
  assert.equal(post.url, "http://127.0.0.1:25345/auth/login");
  assert.equal(post.options.headers["X-ABPilot-Client"], "cli-ui");
  assert.ok(result.calls.every(({ url }) => !url.includes("/peer/")));
  assert.match([...result.storage.values()][0], /"signedIn":true/);
});

test("closing desktop login is cancellation, not a reload or automatic re-prompt loop", async () => {
  const result = await gate({ cancel: true });
  assert.equal(result.reloads, 0);
  assert.equal(result.elements.get("action").textContent, "Sign in");
  assert.equal(result.calls.filter(({ options }) => options.method === "POST").length, 1);
});

test("a public origin never probes a local API or the remote host's login API", async () => {
  const result = await gate({ hostname: "public.example", click: false });
  assert.equal(result.calls.length, 0);
  assert.equal(result.reloads, 0);
});

test("mobile bridge remains preferred over browser gateway discovery", async () => {
  let signedIn = 0;
  const result = await gate({ native: { login: async () => { signedIn++; return { id: "u" }; } } });
  assert.equal(signedIn, 1);
  assert.equal(result.calls.length, 0);
  assert.equal(result.reloads, 1);
});

test("desktop gate waits for stored-session restoration before asking for login", async () => {
  const result = await gate({ restoring: true });
  assert.equal(result.reloads, 1);
  const postIndex = result.calls.findIndex(({ options }) => options.method === "POST");
  assert.ok(postIndex >= 5);
});
