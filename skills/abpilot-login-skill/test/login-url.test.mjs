import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../web/src/lib/api.ts", import.meta.url), "utf8");

test("Open uses the same workspace deep link as Copy", () => {
  const page = readFileSync(new URL("../web/src/pages/AccountPage.tsx", import.meta.url), "utf8");
  assert.match(page, /<CopyButton value=\{workspace\.deepLink\} \/>/);
  assert.match(page, /<a\s+href=\{workspace\.deepLink\}[^>]*>\s*Open\s*<\/a>/);
});
const rootCode = source.split("export class ApiError")[0].replace("export const apiRoot", "const apiRoot");

test("login entry uses the iframe's hash router", () => {
  const manifest = JSON.parse(readFileSync(new URL("../app/package.json", import.meta.url), "utf8"));
  assert.equal(manifest.abpilot.auth.login, "/#/login");
  const server = readFileSync(new URL("../app/index.js", import.meta.url), "utf8");
  assert.match(server, /app\.auth\.require\(\{ login: "\/#\/login"/);
});

for (const prefix of ["", "/endpoint/workdir"]) {
  for (const route of ["/", "/#/login", "/login", "/login/"]) {
    for (const embedded of [false, true]) {
      const href = `http://localhost:8080${prefix}/abpilot-login-skill/iframe${route}`;
      test(`login API root: ${href}, embedded=${embedded}`, () => {
        const self = {};
        const result = runInNewContext(`${rootCode}\napiRoot.href`, {
          URL,
          location: new URL(href),
          document: { baseURI: href },
          window: { self, top: embedded ? {} : self },
        });
        assert.equal(result, `http://localhost:8080${prefix}/abpilot-login-skill/api/`);
      });
    }
  }
}
