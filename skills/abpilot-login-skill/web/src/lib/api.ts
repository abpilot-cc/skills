// Resolve the API root for both in-iframe hosting and a workspace-root page.
// Never hard-code `/<name>` or `/api`; the host may mount this UI under an
// external `/<endpoint>/<workdir>/` prefix.
const embedded = window.self !== window.top;
const iframePath = location.pathname.match(/^(.*\/iframe)(?:\/|$)/)?.[1];
const iframeSurface = embedded || Boolean(iframePath);
// Legacy /iframe/login[/] URLs and directly opened iframe pages must use the
// iframe root, not the current SPA route, to resolve sibling APIs.
const base = iframePath
  ? `${location.origin}${iframePath}/`
  : embedded
  ? document.baseURI
  : `${location.origin}${location.pathname.replace(/\/?$/, "/")}`;

export const apiRoot = new URL(iframeSurface ? "../api/" : "api/", base);

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

type Json = Record<string, unknown>;

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(new URL(path, apiRoot), { ...init, headers });
  } catch (err) {
    throw new ApiError(
      0,
      "network_error",
      err instanceof Error ? err.message : "Network request failed"
    );
  }

  const text = await response.text();
  let body: Json | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as Json;
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      String(body?.error ?? "http_error"),
      String(body?.message ?? `HTTP ${response.status}`)
    );
  }

  return body as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case "invalid_email":
        return "Enter a valid email address.";
      case "invalid_code":
        return "That code is wrong or expired. Request a new one.";
      case "invalid_request":
        return "Check the address and the code, then try again.";
      case "rate_limited":
        return "Too many requests. Wait a minute before trying again.";
      case "endpoint_conflict":
        return "This endpoint is already registered to another account.";
      case "not_your_endpoint":
        return "That endpoint belongs to another account.";
      case "endpoint_not_found":
        return "That endpoint no longer exists.";
      case "network_error":
        return "Cannot reach the auth service. Check your connection.";
      case "local_only":
        return "That setting can only be changed from this machine.";
      case "http_error":
      case "Not Found":
        // A 404 without the host's JSON error shape means the route is missing
        // from the running workspace service — usually an older process that
        // predates this skill's API.
        return err.status === 404
          ? "The workspace service is running an older version of this skill. Restart the workspace service, then try again."
          : err.message;
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
