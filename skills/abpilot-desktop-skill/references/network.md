# Desktop network proxy and sharing

Use the installed Desktop's local management API from a trusted local tool.
The only tray controls are **Network Proxy** (this machine accepts proxy
clients) and **Network Sharing** (this machine acts as an exit for other
devices on the same account). Both start off for a new account. Each device
must sign in. Sharing is independent of workspace exposure. Never change a
workspace's external access to solve a proxy problem.

## Authentication

Read [runtime.json locally](desktop.md#find-the-current-connection-information).
Use `builtinUrl` with `/built-in/v1/network` and the `x-abpilot-builtin-token`
header on every request. Require a loopback destination, bypass proxies, and
reject redirects. Never display the token, pass it in command arguments, store
it in a config, or send it to an endpoint, gateway or workspace. A missing API
on an older Desktop is not permission to replace or rebuild it.

Example helper for a trusted local Node.js session (Node 18+):

```js
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const dir = process.env.ABPILOT_DESKTOP_DIR || path.join(os.homedir(), ".abpilot", "desktop");
const { builtinUrl, builtinToken } = JSON.parse(fs.readFileSync(path.join(dir, "runtime.json"), "utf8"));
const origin = new URL(builtinUrl);
if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" ||
    !origin.port || !builtinToken) throw Error("Invalid Desktop runtime");
async function network(method, route, body) {
  const res = await fetch(`${origin.origin}/built-in/v1/network/${route}`, {
    method, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "x-abpilot-builtin-token": builtinToken, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw Error(`${res.status}: ${text}`);
  return JSON.parse(text);
}
// Inside an async function: const status = await network("GET", "status");
```

## API

Routes below are relative to `/built-in/v1/network/`. Send JSON.

| Method and route | Body or result |
| --- | --- |
| `GET status` | `signedIn`, `proxy` (enabled, running, address, mode), `sharing` (enabled, running, internet, allowCidrs), inbound/outbound connection counts and `configRevision`. Signed-out responses contain only disabled switches and `signedIn:false`. |
| `PATCH proxy` | `{"enabled":true}` or `false` in the same field. Returns status. Only applications explicitly pointed at the mixed port use it. |
| `PATCH sharing` | Partial object with `enabled`, `udp`, `internet`, `allowCidrs` (array of CIDR strings). Returns status. Omitted fields are preserved. A supplied array replaces the old list. Changing policy closes existing inbound tunnels. |
| `GET endpoints` | `endpoints` lists other registered devices on this account. Each has `endpointId`, optional local alias `name`, and unprobed `online:null`, `sharing:null`. |
| `POST endpoints/test` | `{"endpointId":"<full ID>"}`. Optional `network:"udp"` tests v2 instead of TCP. Returns `online`, protocol-specific `sharing`, `transport` (direct/relay if known) and `latencyMs` (path RTT). A failed probe means unknown, not necessarily offline. |
| `GET config` | `{revision,config}` for this account. Always read before editing. |
| `POST config/validate` | Send `{revision,config}`. Checks rules, targets, and endpoint membership. `{"ok":true}` does not change anything. |
| `PUT config` | Send the same complete validated object, including revision. Returns the applied configuration and new revision. Does not turn on proxy or sharing. |
| `POST match` | `{"host":"git.company.internal","port":443,"network":"udp"}` returns `rule`, `outbound`, resolved `endpointId` or null and `dns`. The optional network defaults to `tcp`. Evaluates the active config without connecting to the destination. IP rules may cause local DNS queries. |
| `GET connections` | `connections`: active `id`, `network` (`tcp` or `udp`), `direction`, `endpointId`, `host`, `port`, `sentBytes`, `receivedBytes` for each flow. Report only requested details. |
| `GET tun/interfaces` | Local signed-in inventory of non-loopback interface names, indices and addresses. It can include virtual interfaces. |
| `POST tun/preflight` | `{"index":7}` using the actual physical interface index. Opens temporary test sockets, verifies binding and rebind. Does not change routes, activate TUN or verify system bypass. |
| `DELETE connections/<id>` | Use an exact ID from the current listing. Cancels that flow. Verify by reading the listing again. |

### Safety and updates

1. Read `status`. If signed out, ask the user to sign in. If the user only
   requests routing, leave both switches unchanged. Do not change system proxy
   settings, shell startup files or the on-disk Desktop configuration.
2. Read `endpoints` and `config`. Resolve an alias or a unique user-supplied ID
   prefix against the account list; store the full ID. Ask for clarification if
   absent, ambiguous, or unlabelled. Never infer device identity from list order.
   Probe an exit before claiming availability. If sharing is off, the user must
   authorize it locally on that device.
3. Merge only the requested changes. Preserve other rules, their order,
   groups, selected members, mode, listener port and final default. Insert
   specific rules before broader matches. Warn about conflicting existing
   rules. Do not switch a global/direct configuration to rule mode implicitly.
4. Validate, then PUT with the read revision. On `409`, reread and re-merge.
   On `400` or `422`, correct the reported rule number, schema, membership,
   or port conflict. On `403`, recheck the local runtime and caller. Never
   retry a write blindly after a timeout. Read back the state first.
5. Read the saved config and `status`, then call `match` on representative
   hosts/IPs. Report the matched rule and actual exit. A successful match
   alone does not prove that the destination is reachable.

## Routing format

The API uses JSON. For a Clash/Mihomo YAML import, translate supported fields
to the JSON structure below. Reject unsupported fields or rules explicitly;
never run YAML tags, scripts or provider downloads. The `abpilot` outbound,
`global` target and `selected` group member are Desktop extensions.

```json
{
  "mixed-port": 7890,
  "mode": "rule",
  "proxies": [
    {"name":"Office","type":"abpilot","endpoint":"<replace with full registered ID>"}
  ],
  "proxy-groups": [
    {"name":"Work","type":"select","proxies":["Office","DIRECT"],"selected":"Office"}
  ],
  "rules": [
    "DOMAIN,blocked.example,REJECT",
    "DOMAIN-SUFFIX,company.internal,Work",
    "DOMAIN-KEYWORD,companyvpn,Office",
    "IP-CIDR,10.20.0.0/16,Office,no-resolve",
    "IP-CIDR6,fd20::/48,Office,no-resolve",
    "DST-PORT,22,Office",
    "MATCH,DIRECT"
  ]
}
```

- First match wins. `DOMAIN-SUFFIX` includes the domain itself and subdomains.
  Use ASCII/punycode names. `DST-PORT` and `SRC-PORT` accept a single port or
  inclusive range (`8000-8080`). `SRC-IP-CIDR` accepts either IP family.
  Source means the actual local client socket. Pass `source:"127.0.0.1:12345"`
  to `POST match` to simulate it; absent sources skip those rules. Put a single
  `MATCH` last in rule mode. New accounts default to `MATCH,DIRECT`.
- A `select` group uses `selected` or its first member. Members may reference
  named endpoints, `DIRECT`, `REJECT`, or previously declared groups.
  Change the selection through a revision-checked config update.
- `mode:"direct"` bypasses rules. `mode:"global"` requires a top-level
  `"global":"Office"` (or another valid target). An unavailable assigned
  endpoint fails closed. Never add a direct fallback without permission.
- `no-resolve` avoids looking up a hostname for that IP rule. Without it,
  Desktop may resolve locally and pin the matched IP. Place domain rules
  first for private DNS. Use HTTP CONNECT or `socks5h` to preserve hostnames.
- No TUN, automatic system proxy, GEOIP, GEOSITE, providers or third-party
  proxy types in this version.

### UDP

- A boolean `status.proxy.udp` indicates support. Set top-level `config.udp`
  through validate/PUT to permit SOCKS5 UDP ASSOCIATE on the mixed listener.
  It defaults to false; TCP-only clients need no changes. The local relay
  accepts unfragmented SOCKS frames from one client IP/port for the lifetime
  of the control socket. A routing config change closes existing associations.
- Insert `NETWORK,UDP,Office` or `NETWORK,TCP,DIRECT` before MATCH where
  appropriate. Other rules match both. Test the UDP exit separately. A
  failed v2 handshake never falls back to a direct socket.
- Only after explicit local approval at the exit, `PATCH sharing` with
  `{"udp":true}` to add UDP to the existing sharing policy. Both `enabled`
  and `udp` must be true. The preference persists while sharing is switched
  off. Use `{"udp":false}` to revoke it. Existing address restrictions apply.
- UDP mappings expire after 60 s idle (10 s for destination port 53).
  A route test does not send UDP traffic or prove the target is reachable.

## TUN readiness

`status.tun.available` is currently false. Do not attempt to enable a system
route, install drivers or interpret a socket preflight as permission to do so.

## Local DNS

Check `GET status` for `dns.running` and `dns.leases`. Read the config, merge
this optional `dns` object, validate and apply with the current revision:

```json
{"enable":true,"listen":"127.0.0.1:1053","nameserver":"192.0.2.53:53","enhanced-mode":"fake-ip","fake-ip-filter":["+.example.org"]}
```

Replace the example with a trusted literal TCP DNS server address. The proxy
switch controls both listeners. Point only proxy-aware clients at this UDP/TCP
loopback port. Do not change OS DNS. `POST dns/test` accepts
`{"host":"example.org","ipv6":false,"network":"udp"}` to run the decision
and resolution in-process without a source address. `DELETE dns/cache` drops
fake mappings; refresh client caches too. These calls require local Desktop auth.

- Rules match the queried name, client protocol and port 53. No recursive
  IP lookups for DNS policy. REJECT returns REFUSED. `redir-host` forwards
  over plain TCP directly or through the selected same-account TCP exit.
  Peer failure returns SERVFAIL. The exit-to-resolver hop is unencrypted.
  Real IP connections subsequently use IP rules; preserve the domain with
  SOCKS5h for domain-based routing.
- `fake-ip` synthesizes A/AAAA (198.18.0.0/16, fdab:5017:1::/112), suppresses
  HTTPS/SVCB hints, and restores names before routing. 8,192 names in memory,
  30 s answer TTL, 5 min lease. Exact names or `+.` suffixes in `fake-ip-filter`
  use real answers. Single labels, localhost and `.local` use the OS resolver.
  Check VPN routes for overlap separately; startup checks interface subnets.
- Put private domains before IP rules or use `no-resolve` to avoid local
  lookups during subsequent connections. DoH/DoT and other application
  resolvers bypass this listener. No DNSSEC validation or OS interception.
## Examples

- “Route GitHub via Office”: resolve Office on this account, merge
  `DOMAIN-SUFFIX,github.com,Office` and any other domains explicitly
  requested, then validate, apply and check `github.com:443`.
- “Share only the office subnet”: after explicit local approval on the exit,
  PATCH `sharing` with `{"enabled":true,"internet":false,"allowCidrs":["10.20.0.0/16"]}`.
  Confirm replacing previous ranges is intended. The default for a new
  account is public Internet only. Local interfaces, loopback, link-local
  and metadata targets remain protected. All devices on the account are
  eligible; there is no individual guest grant.
- “Turn off sharing”: PATCH `sharing` with `{"enabled":false}`, read status
  and verify inbound connections have closed. This leaves proxy use unchanged.
- To check actual connectivity when authorized, use the address from status:
  `curl --noproxy "" --proxy socks5h://127.0.0.1:7890 https://example.com/`.
  Replace the example destination and port. Do not include management headers.
