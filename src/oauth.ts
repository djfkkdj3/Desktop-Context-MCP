import {
  BOOTSTRAP_ADMIN_TOKEN,
  BOOTSTRAP_OAUTH_SIGNING_KEY
} from "./bootstrap.ts";
import type {
  Env,
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthTicketRecord
} from "./types.ts";

export const OAUTH_SCOPE = "desktop.control";
export const OFFLINE_SCOPE = "offline_access";
export const PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
export const AUTHORIZATION_METADATA_PATH = "/.well-known/oauth-authorization-server";
export const OAUTH_REGISTER_PATH = "/oauth/register";
export const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
export const OAUTH_TOKEN_PATH = "/oauth/token";
export const OAUTH_LOGIN_PATH = "/oauth/login";

const SESSION_COOKIE = "desktop_mcp_oauth_session";
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const AUTH_CODE_TTL_SECONDS = 5 * 60;
const LOGIN_TICKET_TTL_SECONDS = 5 * 60;
const INTERNAL_ORIGIN = "https://config-store.internal";

interface SignedPayload {
  typ: "access" | "refresh" | "session";
  iss: string;
  aud: string;
  sub: string;
  client_id?: string;
  scope?: string;
  iat: number;
  exp: number;
  jti: string;
}

interface AuthorizationRequest {
  responseType: "code";
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  resource: string;
  scope: string;
  state: string;
}

export interface McpAuthorization {
  authorized: boolean;
  reason: "ok" | "missing_token" | "invalid_token" | "insufficient_scope";
}

function json(value: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("pragma", "no-cache");
  return new Response(JSON.stringify(value), { ...init, headers });
}

function html(value: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(value, { ...init, headers });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const replacements: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return replacements[character];
  });
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function encodeJson(value: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeJson<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as T;
}

function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(bytes));
}

async function hmac(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return new Uint8Array(signature);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left[index] ^ right[index];
  }
  return mismatch === 0;
}

async function secureEqual(left: string, right: string): Promise<boolean> {
  const [leftDigest, rightDigest] = await Promise.all([digest(left), digest(right)]);
  return constantTimeEqual(base64UrlToBytes(leftDigest), base64UrlToBytes(rightDigest));
}

function signingSecret(env: Env): string {
  return env.OAUTH_SIGNING_KEY || BOOTSTRAP_OAUTH_SIGNING_KEY;
}

function adminSecret(env: Env): string {
  return env.ADMIN_TOKEN || BOOTSTRAP_ADMIN_TOKEN;
}

async function signPayload(payload: SignedPayload, env: Env): Promise<string> {
  const encodedHeader = encodeJson({ alg: "HS256", typ: "JWT" });
  const encodedPayload = encodeJson(payload);
  const input = `${encodedHeader}.${encodedPayload}`;
  const signature = await hmac(input, signingSecret(env));
  return `${input}.${bytesToBase64Url(signature)}`;
}

async function verifyPayload(
  token: string,
  env: Env,
  expected: { typ: SignedPayload["typ"]; issuer: string; audience: string }
): Promise<SignedPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const expectedSignature = await hmac(`${parts[0]}.${parts[1]}`, signingSecret(env));
    const actualSignature = base64UrlToBytes(parts[2]);
    if (!constantTimeEqual(expectedSignature, actualSignature)) return null;

    const payload = decodeJson<SignedPayload>(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    if (
      payload.typ !== expected.typ ||
      payload.iss !== expected.issuer ||
      payload.aud !== expected.audience ||
      payload.exp <= now ||
      payload.iat > now + 60 ||
      typeof payload.jti !== "string"
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function store(env: Env) {
  return env.CONFIG_STORE.get(env.CONFIG_STORE.idFromName("global"));
}

async function storeRequest<T>(
  env: Env,
  path: string,
  init: RequestInit = {}
): Promise<{ response: Response; body: T | null }> {
  const response = await store(env).fetch(new Request(INTERNAL_ORIGIN + path, init));
  let body: T | null = null;
  try {
    body = (await response.json()) as T;
  } catch {
    body = null;
  }
  return { response, body };
}

async function readClient(env: Env, clientId: string): Promise<OAuthClientRecord | null> {
  const result = await storeRequest<OAuthClientRecord>(
    env,
    `/oauth/client?client_id=${encodeURIComponent(clientId)}`
  );
  return result.response.ok ? result.body : null;
}

async function saveClient(env: Env, record: OAuthClientRecord): Promise<void> {
  const result = await storeRequest(env, "/oauth/client", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(record)
  });
  if (!result.response.ok) throw new Error("Unable to save OAuth client");
}

async function saveAuthorizationCode(
  env: Env,
  code: string,
  record: OAuthCodeRecord
): Promise<void> {
  const result = await storeRequest(env, "/oauth/code", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: await digest(code), record })
  });
  if (!result.response.ok) throw new Error("Unable to save authorization code");
}

async function consumeAuthorizationCode(
  env: Env,
  code: string
): Promise<OAuthCodeRecord | null> {
  const result = await storeRequest<OAuthCodeRecord>(env, "/oauth/code", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: await digest(code) })
  });
  return result.response.ok ? result.body : null;
}

async function saveLoginTicket(env: Env, ticket: string): Promise<void> {
  const record: OAuthTicketRecord = {
    expiresAt: Math.floor(Date.now() / 1000) + LOGIN_TICKET_TTL_SECONDS
  };
  const result = await storeRequest(env, "/oauth/ticket", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: await digest(ticket), record })
  });
  if (!result.response.ok) throw new Error("Unable to save OAuth login ticket");
}

async function consumeLoginTicket(env: Env, ticket: string): Promise<boolean> {
  const result = await storeRequest<OAuthTicketRecord>(env, "/oauth/ticket", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: await digest(ticket) })
  });
  return Boolean(
    result.response.ok &&
      result.body &&
      result.body.expiresAt > Math.floor(Date.now() / 1000)
  );
}

function parseBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}

function parseCookies(request: Request): Map<string, string> {
  const values = new Map<string, string>();
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    values.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return values;
}

async function createSession(origin: string, env: Env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return signPayload(
    {
      typ: "session",
      iss: origin,
      aud: origin,
      sub: "owner",
      iat: now,
      exp: now + SESSION_TTL_SECONDS,
      jti: crypto.randomUUID()
    },
    env
  );
}

async function hasValidSession(request: Request, env: Env): Promise<boolean> {
  const origin = new URL(request.url).origin;
  const token = parseCookies(request).get(SESSION_COOKIE);
  if (!token) return false;
  return Boolean(
    await verifyPayload(token, env, {
      typ: "session",
      issuer: origin,
      audience: origin
    })
  );
}

function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/oauth; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

function isAllowedRedirectUri(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      ((url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
        url.protocol === "http:")
    );
  } catch {
    return false;
  }
}

function normalizedScope(value: string | null): string {
  const scopes = (value || OAUTH_SCOPE)
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean);
  const unique = [...new Set(scopes)];
  const supported = new Set([OAUTH_SCOPE, OFFLINE_SCOPE]);
  if (unique.some((scope) => !supported.has(scope))) {
    throw new Error("invalid_scope");
  }
  if (!unique.includes(OAUTH_SCOPE)) unique.unshift(OAUTH_SCOPE);
  return unique.join(" ");
}

async function parseAuthorizationRequest(
  values: URLSearchParams,
  env: Env,
  origin: string
): Promise<AuthorizationRequest> {
  const responseType = values.get("response_type");
  const clientId = values.get("client_id") || "";
  const redirectUri = values.get("redirect_uri") || "";
  const codeChallenge = values.get("code_challenge") || "";
  const codeChallengeMethod = values.get("code_challenge_method");
  const resource = values.get("resource") || origin;

  if (responseType !== "code") throw new Error("unsupported_response_type");
  if (!clientId) throw new Error("invalid_client");
  const client = await readClient(env, clientId);
  if (!client) throw new Error("invalid_client");
  if (!client.redirectUris.includes(redirectUri)) throw new Error("invalid_redirect_uri");
  if (!codeChallenge || codeChallengeMethod !== "S256") throw new Error("invalid_request");
  if (resource !== origin) throw new Error("invalid_target");

  return {
    responseType: "code",
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod: "S256",
    resource,
    scope: normalizedScope(values.get("scope")),
    state: values.get("state") || ""
  };
}

function authorizationForm(request: AuthorizationRequest, error = ""): string {
  const hidden = [
    ["response_type", request.responseType],
    ["client_id", request.clientId],
    ["redirect_uri", request.redirectUri],
    ["code_challenge", request.codeChallenge],
    ["code_challenge_method", request.codeChallengeMethod],
    ["resource", request.resource],
    ["scope", request.scope],
    ["state", request.state]
  ]
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize Desktop Context MCP</title>
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif,system-ui,sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
    main { width: min(430px, calc(100% - 32px)); border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); border-radius: 14px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { opacity: .78; line-height: 1.45; }
    label { display: grid; gap: 7px; font-weight: 650; margin: 20px 0 14px; }
    input, button { font: inherit; border-radius: 8px; padding: 11px; }
    input { border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: Field; color: FieldText; }
    button { width: 100%; border: 0; background: Highlight; color: HighlightText; font-weight: 750; cursor: pointer; }
    .error { color: #b42318; opacity: 1; }
    code { overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main>
    <h1>Authorize Desktop Context MCP</h1>
    <p>Enter the Worker access key from the desktop application. This grants ChatGPT the <code>${escapeHtml(request.scope)}</code> permission.</p>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
    <form method="post" action="${OAUTH_AUTHORIZE_PATH}">
      ${hidden}
      <label>Worker access key<input type="password" name="access_key" autocomplete="current-password" required autofocus /></label>
      <button type="submit">Authorize ChatGPT</button>
    </form>
  </main>
</body>
</html>`;
}

function loginPage(ready = false, error = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Desktop Context MCP OAuth</title>
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif,system-ui,sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
    main { width: min(430px, calc(100% - 32px)); border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); border-radius: 14px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { opacity: .78; line-height: 1.45; }
    label { display: grid; gap: 7px; font-weight: 650; margin: 20px 0 14px; }
    input, button { font: inherit; border-radius: 8px; padding: 11px; }
    input { border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: Field; color: FieldText; }
    button { width: 100%; border: 0; background: Highlight; color: HighlightText; font-weight: 750; cursor: pointer; }
    .success { color: #087443; opacity: 1; }
    .error { color: #b42318; opacity: 1; }
  </style>
</head>
<body>
  <main>
    <h1>Desktop Context MCP OAuth</h1>
    ${ready
      ? '<p class="success">This browser is authorized. ChatGPT OAuth can now complete without asking for the token again.</p>'
      : `<p>Authorize this desktop connection once, then create or reconnect the MCP app in ChatGPT.</p>
         ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
         <form method="post" action="${OAUTH_LOGIN_PATH}">
           <label>Worker access key<input type="password" name="access_key" autocomplete="current-password" required autofocus /></label>
           <button type="submit">Authorize this browser</button>
         </form>`}
  </main>
</body>
</html>`;
}

async function redirectWithAuthorizationCode(
  request: AuthorizationRequest,
  env: Env
): Promise<Response> {
  const code = randomToken();
  await saveAuthorizationCode(env, code, {
    clientId: request.clientId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    resource: request.resource,
    scope: request.scope,
    expiresAt: Math.floor(Date.now() / 1000) + AUTH_CODE_TTL_SECONDS
  });

  const target = new URL(request.redirectUri);
  target.searchParams.set("code", code);
  if (request.state) target.searchParams.set("state", request.state);
  return new Response(null, {
    status: 302,
    headers: {
      location: target.toString(),
      "cache-control": "no-store"
    }
  });
}

function oauthError(error: string, description: string, status = 400): Response {
  return json({ error, error_description: description }, { status });
}

async function handleRegistration(request: Request): Promise<Response> {
  if (request.method !== "POST") return oauthError("invalid_request", "Use POST", 405);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Body must be valid JSON");
  }

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((value): value is string => typeof value === "string")
    : [];
  if (
    redirectUris.length === 0 ||
    redirectUris.length > 10 ||
    redirectUris.some((uri) => !isAllowedRedirectUri(uri))
  ) {
    return oauthError("invalid_redirect_uri", "redirect_uris must contain valid HTTPS URLs");
  }
  if (
    body.token_endpoint_auth_method !== undefined &&
    body.token_endpoint_auth_method !== "none"
  ) {
    return oauthError(
      "invalid_client_metadata",
      "Only token_endpoint_auth_method=none is supported"
    );
  }

  const clientId = crypto.randomUUID();
  const record: OAuthClientRecord = {
    clientId,
    clientName:
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name.trim().slice(0, 200)
        : "ChatGPT MCP client",
    redirectUris: [...new Set(redirectUris)],
    tokenEndpointAuthMethod: "none",
    createdAt: Math.floor(Date.now() / 1000)
  };

  return json({ record }, { status: 201 });
}

async function registerClient(request: Request, env: Env): Promise<Response> {
  const validated = await handleRegistration(request);
  if (!validated.ok) return validated;
  const payload = (await validated.json()) as { record: OAuthClientRecord };
  await saveClient(env, payload.record);
  return json(
    {
      client_id: payload.record.clientId,
      client_id_issued_at: payload.record.createdAt,
      client_name: payload.record.clientName,
      redirect_uris: payload.record.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"]
    },
    { status: 201 }
  );
}

async function authorize(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let values: URLSearchParams;
  let accessKey = "";

  if (request.method === "GET") {
    values = url.searchParams;
  } else if (request.method === "POST") {
    const form = await request.formData();
    values = new URLSearchParams();
    for (const key of [
      "response_type",
      "client_id",
      "redirect_uri",
      "code_challenge",
      "code_challenge_method",
      "resource",
      "scope",
      "state"
    ]) {
      const value = form.get(key);
      if (typeof value === "string") values.set(key, value);
    }
    accessKey = String(form.get("access_key") || "");
  } else {
    return oauthError("invalid_request", "Use GET or POST", 405);
  }

  const origin = url.origin;
  let parsed: AuthorizationRequest;
  try {
    parsed = await parseAuthorizationRequest(values, env, origin);
  } catch (error) {
    const code = error instanceof Error ? error.message : "invalid_request";
    return oauthError(code, "The authorization request is invalid");
  }

  if (request.method === "GET" && (await hasValidSession(request, env))) {
    return redirectWithAuthorizationCode(parsed, env);
  }

  if (request.method === "POST") {
    if (!(await secureEqual(accessKey, adminSecret(env)))) {
      return html(authorizationForm(parsed, "The Worker access key is incorrect."), { status: 401 });
    }
    const response = await redirectWithAuthorizationCode(parsed, env);
    const headers = new Headers(response.headers);
    headers.append("set-cookie", sessionCookie(await createSession(origin, env)));
    return new Response(response.body, { status: response.status, headers });
  }

  return html(authorizationForm(parsed));
}

async function issueTokens(
  env: Env,
  origin: string,
  values: {
    clientId: string;
    resource: string;
    scope: string;
  }
): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const base = {
    iss: origin,
    aud: values.resource,
    sub: "owner",
    client_id: values.clientId,
    scope: values.scope,
    iat: now
  };
  const accessToken = await signPayload(
    {
      ...base,
      typ: "access",
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
      jti: crypto.randomUUID()
    },
    env
  );
  const refreshToken = await signPayload(
    {
      ...base,
      typ: "refresh",
      exp: now + REFRESH_TOKEN_TTL_SECONDS,
      jti: crypto.randomUUID()
    },
    env
  );

  return json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: values.scope,
    resource: values.resource
  });
}

async function exchangeToken(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return oauthError("invalid_request", "Use POST", 405);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return oauthError("invalid_request", "Expected form-encoded token request");
  }

  const origin = new URL(request.url).origin;
  const grantType = String(form.get("grant_type") || "");
  const clientId = String(form.get("client_id") || "");
  if (!clientId || !(await readClient(env, clientId))) {
    return oauthError("invalid_client", "Unknown OAuth client", 401);
  }

  if (grantType === "authorization_code") {
    const code = String(form.get("code") || "");
    const redirectUri = String(form.get("redirect_uri") || "");
    const codeVerifier = String(form.get("code_verifier") || "");
    const requestedResource = String(form.get("resource") || origin);
    if (!code || !redirectUri || !codeVerifier) {
      return oauthError("invalid_request", "code, redirect_uri, and code_verifier are required");
    }

    const record = await consumeAuthorizationCode(env, code);
    if (!record || record.expiresAt <= Math.floor(Date.now() / 1000)) {
      return oauthError("invalid_grant", "Authorization code is invalid or expired");
    }
    if (
      record.clientId !== clientId ||
      record.redirectUri !== redirectUri ||
      record.resource !== requestedResource ||
      (await digest(codeVerifier)) !== record.codeChallenge
    ) {
      return oauthError("invalid_grant", "Authorization code validation failed");
    }

    return issueTokens(env, origin, {
      clientId,
      resource: record.resource,
      scope: record.scope
    });
  }

  if (grantType === "refresh_token") {
    const token = String(form.get("refresh_token") || "");
    const requestedResource = String(form.get("resource") || origin);
    const payload = await verifyPayload(token, env, {
      typ: "refresh",
      issuer: origin,
      audience: requestedResource
    });
    if (!payload || payload.client_id !== clientId || !payload.scope) {
      return oauthError("invalid_grant", "Refresh token is invalid or expired");
    }

    return issueTokens(env, origin, {
      clientId,
      resource: requestedResource,
      scope: payload.scope
    });
  }

  return oauthError("unsupported_grant_type", "Supported grants: authorization_code, refresh_token");
}

async function oauthLogin(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const origin = url.origin;

  if (request.method === "GET") {
    const ticket = url.searchParams.get("ticket");
    if (ticket) {
      if (!(await consumeLoginTicket(env, ticket))) {
        return html(loginPage(false, "This one-time login link is invalid or expired."), {
          status: 401
        });
      }
      const headers = new Headers({
        location: `${OAUTH_LOGIN_PATH}?ready=1`,
        "cache-control": "no-store"
      });
      headers.append("set-cookie", sessionCookie(await createSession(origin, env)));
      return new Response(null, { status: 302, headers });
    }
    return html(loginPage(url.searchParams.get("ready") === "1"));
  }

  if (request.method === "POST") {
    const form = await request.formData();
    const accessKey = String(form.get("access_key") || "");
    if (!(await secureEqual(accessKey, adminSecret(env)))) {
      return html(loginPage(false, "The Worker access key is incorrect."), { status: 401 });
    }
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", sessionCookie(await createSession(origin, env)));
    return html(loginPage(true), { headers });
  }

  return oauthError("invalid_request", "Use GET or POST", 405);
}

export function protectedResourceMetadata(origin: string): Record<string, unknown> {
  return {
    resource: origin,
    authorization_servers: [origin],
    scopes_supported: [OAUTH_SCOPE, OFFLINE_SCOPE],
    bearer_methods_supported: ["header"],
    resource_documentation: `${origin}/`
  };
}

export function authorizationServerMetadata(origin: string): Record<string, unknown> {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${OAUTH_AUTHORIZE_PATH}`,
    token_endpoint: `${origin}${OAUTH_TOKEN_PATH}`,
    registration_endpoint: `${origin}${OAUTH_REGISTER_PATH}`,
    token_endpoint_auth_methods_supported: ["none"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [OAUTH_SCOPE, OFFLINE_SCOPE],
    client_id_metadata_document_supported: false
  };
}

export function oauthChallenge(
  origin: string,
  error: "invalid_token" | "insufficient_scope" = "invalid_token",
  description = "Authorize this app to continue"
): string {
  return `Bearer resource_metadata="${origin}${PROTECTED_RESOURCE_PATH}", scope="${OAUTH_SCOPE}", error="${error}", error_description="${description.replace(/"/g, "'")}"`;
}

export async function authorizeMcpRequest(
  request: Request,
  env: Env
): Promise<McpAuthorization> {
  const token = parseBearer(request);
  if (!token) return { authorized: false, reason: "missing_token" };

  if (env.MCP_AUTH_TOKEN && (await secureEqual(token, env.MCP_AUTH_TOKEN))) {
    return { authorized: true, reason: "ok" };
  }

  const origin = new URL(request.url).origin;
  const payload = await verifyPayload(token, env, {
    typ: "access",
    issuer: origin,
    audience: origin
  });
  if (!payload) return { authorized: false, reason: "invalid_token" };
  const scopes = new Set((payload.scope || "").split(/\s+/).filter(Boolean));
  if (!scopes.has(OAUTH_SCOPE)) {
    return { authorized: false, reason: "insufficient_scope" };
  }
  return { authorized: true, reason: "ok" };
}

export async function createLoginTicket(env: Env, origin: string): Promise<string> {
  const ticket = randomToken();
  await saveLoginTicket(env, ticket);
  return `${origin}${OAUTH_LOGIN_PATH}?ticket=${encodeURIComponent(ticket)}`;
}

export async function handleOAuthRoute(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = url.origin;

  if (
    url.pathname === PROTECTED_RESOURCE_PATH ||
    url.pathname === `${PROTECTED_RESOURCE_PATH}/mcp`
  ) {
    return request.method === "GET"
      ? json(protectedResourceMetadata(origin))
      : oauthError("invalid_request", "Use GET", 405);
  }
  if (url.pathname === AUTHORIZATION_METADATA_PATH) {
    return request.method === "GET"
      ? json(authorizationServerMetadata(origin))
      : oauthError("invalid_request", "Use GET", 405);
  }
  if (url.pathname === OAUTH_REGISTER_PATH) return registerClient(request, env);
  if (url.pathname === OAUTH_AUTHORIZE_PATH) return authorize(request, env);
  if (url.pathname === OAUTH_TOKEN_PATH) return exchangeToken(request, env);
  if (url.pathname === OAUTH_LOGIN_PATH) return oauthLogin(request, env);
  return null;
}
