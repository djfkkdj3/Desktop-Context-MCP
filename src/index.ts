import { DESKTOP_TOOL_DEFINITIONS } from "./desktop-tools.generated.ts";
import { createBridgeTicket, verifyBridgeTicket } from "./bridge-auth.ts";
import { BOOTSTRAP_ADMIN_TOKEN } from "./bootstrap.ts";
import type { BridgeInvocationResult, Env, JsonRpcRequest, JsonRpcResponse } from "./types.ts";
import {
  OAUTH_SCOPE,
  PROTECTED_RESOURCE_PATH,
  authorizeMcpRequest,
  handleOAuthRoute,
  oauthChallenge
} from "./oauth.ts";

export { FollowUpConfigStore } from "./config-store.ts";
export { BrowserBridge } from "./browser-bridge.ts";

const MCP_PATH = "/mcp";
const ADMIN_BRIDGE_TICKET_PATH = "/admin/bridge-ticket";
const ADMIN_BRIDGE_STATUS_PATH = "/admin/bridge-status";
const BRIDGE_SOCKET_PATH = "/bridge/socket";
const PROTOCOL_VERSION = "2025-03-26";
const SERVER_VERSION = "4.5.4";
const BRIDGE_ORIGIN = "https://browser-bridge.internal";
const ACCEPT_TIMEOUT_MS = 15_000;

const STATUS_TOOL = {
  name: "desktop_connection_status",
  description: "Check whether the local Desktop Context MCP application is connected and report asynchronous task and streaming capabilities.",
  inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false }
} as const;

const TASK_STATUS_TOOL = {
  name: "task_status",
  description: "Return the current status and metadata for an asynchronous desktop task.",
  inputSchema: {
    type: "object",
    properties: { task_id: { type: "string" } },
    required: ["task_id"],
    additionalProperties: false
  }
} as const;

const TASK_READ_TOOL = {
  name: "task_read",
  description: "Read ordered streamed stdout, stderr, content, lifecycle, and completion events from an asynchronous task after a cursor.",
  inputSchema: {
    type: "object",
    properties: {
      task_id: { type: "string" },
      cursor: { type: "integer", minimum: 0 },
      max_events: { type: "integer", minimum: 1, maximum: 2000 }
    },
    required: ["task_id"],
    additionalProperties: false
  }
} as const;

const TASK_RESULT_TOOL = {
  name: "task_result",
  description: "Return an asynchronous task result when finished, or its current not-ready status without waiting.",
  inputSchema: {
    type: "object",
    properties: { task_id: { type: "string" } },
    required: ["task_id"],
    additionalProperties: false
  }
} as const;

const TASK_CANCEL_TOOL = {
  name: "task_cancel",
  description: "Request cancellation of an asynchronous desktop task without blocking on shutdown.",
  inputSchema: {
    type: "object",
    properties: { task_id: { type: "string" }, reason: { type: "string" } },
    required: ["task_id"],
    additionalProperties: false
  }
} as const;

const TASK_LIST_TOOL = {
  name: "task_list",
  description: "List asynchronous tasks for this MCP conversation, optionally filtered by model instance and status.",
  inputSchema: {
    type: "object",
    properties: {
      instance_id: { type: "string" },
      status: { type: "string", enum: ["queued", "running", "completed", "failed", "cancelled"] },
      limit: { type: "integer", minimum: 1, maximum: 500 }
    },
    required: [],
    additionalProperties: false
  }
} as const;


const CONTROL_TOOLS = [STATUS_TOOL, TASK_STATUS_TOOL, TASK_READ_TOOL, TASK_RESULT_TOOL, TASK_CANCEL_TOOL, TASK_LIST_TOOL];
const RAW_TOOL_DEFINITIONS = [...CONTROL_TOOLS, ...DESKTOP_TOOL_DEFINITIONS];

const TOOL_ALIASES: Record<string, string> = {
  connection_status: "desktop_connection_status",
  async_status: "task_status",
  async_read: "task_read",
  async_result: "task_result",
  async_cancel: "task_cancel",
  async_list: "task_list",

  host_info: "system_info",
  env_list: "list_environment",
  env_get: "get_environment_variable",
  env_set: "set_environment_variable",
  path_open: "open_path",
  web_open: "open_url",
  note_send: "show_notification",

  file_stat: "fs_stat",
  file_list: "fs_list",
  file_find: "fs_glob",
  text_read: "fs_read_text",
  bytes_read: "fs_read_binary",
  text_write: "fs_write_text",
  bytes_write: "fs_write_binary",
  dir_make: "fs_mkdir",
  file_copy: "fs_copy",
  file_move: "fs_move",
  file_delete: "fs_delete",
  file_hash: "fs_hash",

  cmd_run: "shell_execute",
  job_start: "process_start",
  job_read: "process_read",
  job_write: "process_write",
  job_stop: "process_kill",
  job_list: "process_list",

  py_info: "python_info",
  py_run: "python_execute",
  py_session_start: "python_session_start",
  py_session_run: "python_session_execute",
  py_session_stop: "python_session_stop",
  py_env_make: "python_create_venv",
  py_package: "python_pip",

  conv_tool_create: "tool_create",
  conv_tool_update: "tool_update",
  conv_tool_delete: "tool_delete",
  conv_tool_list: "tool_list_created",
  conv_tool_get: "tool_get_created",
  conv_tool_run: "tool_call_created",
  conv_tool_clear: "tool_clear_conversation_cache",
  toolbox: "custom_tool",
  global_tool_create: "create_tool",
  global_tool_list: "list_tools",
  global_tool_get: "get_tool",
  global_tool_parse: "parse_tool",
  global_tool_run: "run_tool",
  global_tool_delete: "delete_tool",

  workspace_status: "sandbox_status",
  workspace_list: "sandbox_list",
  workspace_remove: "sandbox_remove",

  screen_list: "desktop_get_screens",
  screen_capture: "desktop_screenshot",
  pointer_get: "desktop_get_cursor",
  pointer_move: "desktop_move_mouse",
  pointer_click: "desktop_click",
  pointer_drag: "desktop_drag",
  keys_type: "desktop_type_text",
  keys_press: "desktop_press_key",
  keys_combo: "desktop_hotkey",
  clip_read: "clipboard_read",
  clip_write: "clipboard_write",
  win_list: "window_list",
  win_focus: "window_focus",
  win_action: "window_action",

  web_state: "browser_get_state",
  web_go: "browser_navigate",
  web_back: "browser_back",
  web_forward: "browser_forward",
  web_refresh: "browser_reload",
  web_js: "browser_execute_javascript",
  web_capture: "browser_screenshot",
  web_devtools: "browser_send_cdp",
  web_zoom: "browser_set_zoom",
  web_close: "browser_close"
};

const ALIAS_DESCRIPTIONS: Record<string, string> = {
  connection_status: "Check whether the local desktop host is connected and ready.",
  async_status: "Check one background task by task_id.",
  async_read: "Read streamed events from one background task after a cursor.",
  async_result: "Return a background task result when complete, or a not-ready status.",
  async_cancel: "Cancel a background task without waiting for shutdown.",
  async_list: "List background tasks for this conversation or model instance.",
  host_info: "Return basic information about the isolated Windows workspace runtime.",
  env_list: "List environment variables inside this model instance workspace.",
  env_get: "Read one environment variable inside this model instance workspace.",
  env_set: "Set or remove an environment variable for future workspace actions.",
  path_open: "Open a workspace path in this model instance background desktop.",
  web_open: "Open a URL in this model instance background browser.",
  note_send: "Record a quiet notification-style event inside the model workspace.",
  cmd_run: "Run a Windows command-line action inside this model instance workspace.",
  job_start: "Start a retained background program inside this model instance workspace.",
  job_read: "Read retained output from a background program owned by this model instance.",
  job_write: "Send input to a background program owned by this model instance.",
  job_stop: "Stop a background program owned by this model instance.",
  job_list: "List background programs owned by this model instance.",
  py_info: "Return Python runtime details for this model instance workspace.",
  py_run: "Run Python code inside this model instance workspace.",
  py_session_start: "Start a persistent Python session for this model instance.",
  py_session_run: "Run code in a persistent Python session owned by this model instance.",
  py_session_stop: "Stop a persistent Python session owned by this model instance.",
  py_env_make: "Create a Python virtual environment inside this model instance workspace.",
  py_package: "Run Python package-management actions inside this model instance workspace.",
  toolbox: "List, inspect, create, update, delete, or run built-in and model-created tools through one control surface.",
  global_tool_run: "Run a built-in or model-created tool by name, including aliases, when the visible tool list has not refreshed.",
  workspace_remove: "Remove a selected isolated workspace and optionally delete its files.",
  screen_capture: "Capture the model instance background desktop, not the user's real screen.",
  web_state: "Return state for this model instance background browser.",
  web_go: "Navigate this model instance background browser to a URL.",
  web_js: "Run JavaScript in this model instance background browser page.",
  web_capture: "Capture this model instance background browser page as an image.",
  web_devtools: "Send a browser DevTools protocol command to this model instance background browser.",
  web_close: "Close this model instance background browser process and optionally clear its profile."
};

function resolveToolAlias(name: string): string {
  return TOOL_ALIASES[name] || name;
}

function aliasToolDefinitions() {
  const rawByName: Map<string, { name: string; description: string; inputSchema: Record<string, unknown> }> = new Map(RAW_TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));
  return Object.entries(TOOL_ALIASES).map(([alias, target]) => {
    const raw = rawByName.get(target);
    if (!raw) throw new Error(`Alias ${alias} points to missing tool ${target}`);
    return {
      name: alias,
      description: ALIAS_DESCRIPTIONS[alias] || raw.description,
      inputSchema: raw.inputSchema
    };
  });
}

const ALIAS_TOOL_DEFINITIONS = aliasToolDefinitions();
const TOOL_DEFINITIONS = [...RAW_TOOL_DEFINITIONS, ...ALIAS_TOOL_DEFINITIONS];
const PUBLISHED_TOOL_DEFINITIONS = ALIAS_TOOL_DEFINITIONS;
const BUILTIN_TOOL_NAMES: Set<string> = new Set(TOOL_DEFINITIONS.map((tool) => tool.name));
const TASK_CONTROL_NAMES = new Set(["task_status", "task_read", "task_result", "task_cancel", "task_list"]);
const IMMEDIATE_TOOL_NAMES = new Set(["desktop_connection_status", "task_status", "task_read", "task_result", "task_cancel", "task_list"]);

function publishedToolDefinitions() {
  return PUBLISHED_TOOL_DEFINITIONS;
}

function json(value: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(value), { ...init, headers });
}

function text(value: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "text/plain; charset=utf-8");
  return new Response(value, { ...init, headers });
}

function rpcResult(id: JsonRpcRequest["id"], result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id: JsonRpcRequest["id"], code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: data === undefined ? { code, message } : { code, message, data } };
}

function parseBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}

async function secureEqual(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [aDigest, bDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right))
  ]);
  const a = new Uint8Array(aDigest);
  const b = new Uint8Array(bDigest);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a[index] ^ b[index];
  return mismatch === 0;
}

async function isAuthorized(request: Request, expected?: string): Promise<boolean> {
  if (!expected) return true;
  const supplied = parseBearer(request);
  return supplied ? secureEqual(supplied, expected) : false;
}

function allowedAdminOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const rules = (env.ALLOWED_ADMIN_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
  return rules.some((rule) => origin === rule || origin.startsWith(rule)) ? origin : null;
}

function adminCorsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers({
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-max-age": "86400",
    vary: "Origin"
  });
  const origin = allowedAdminOrigin(request, env);
  if (origin) headers.set("access-control-allow-origin", origin);
  return headers;
}

function withHeaders(response: Response, additions: Headers): Response {
  const headers = new Headers(response.headers);
  additions.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function mcpHeaders(): Headers {
  return new Headers({
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-instance-id, x-openai-agent-id, x-agent-id, x-model-instance-id",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-expose-headers": "mcp-session-id, mcp-instance-id, www-authenticate",
    "cache-control": "no-store",
    vary: "Accept"
  });
}

function bridgeStub(env: Env) {
  return env.BROWSER_BRIDGE.get(env.BROWSER_BRIDGE.idFromName("global"));
}

async function bridgeJson(env: Env, pathname: string, init?: RequestInit): Promise<{ response: Response; body: any }> {
  const response = await bridgeStub(env).fetch(new Request(`${BRIDGE_ORIGIN}${pathname}`, init));
  let body: any = null;
  try { body = await response.json(); } catch { body = null; }
  return { response, body };
}

async function bridgeStatus(env: Env): Promise<any> {
  return (await bridgeJson(env, "/status")).body;
}

async function invokeBridge(
  env: Env,
  name: string,
  args: Record<string, unknown>,
  conversationId: string,
  instanceId: string
): Promise<BridgeInvocationResult> {
  const taskId = crypto.randomUUID();
  const { response, body } = await bridgeJson(env, "/invoke", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      taskId,
      name,
      arguments: args,
      timeoutMs: ACCEPT_TIMEOUT_MS,
      conversationId,
      instanceId
    })
  });
  if (!body) return { ok: false, error: { message: `Desktop bridge returned HTTP ${response.status} without valid JSON` } };
  return body as BridgeInvocationResult;
}

async function bridgeCatalog(env: Env, conversationId: string): Promise<any> {
  const { response, body } = await bridgeJson(env, `/catalog?conversationId=${encodeURIComponent(conversationId)}`);
  if (!response.ok || !body) return { conversationId, revision: null, tools: [] };
  return body;
}

async function bridgeTaskGet(env: Env, action: "status" | "read" | "result", args: Record<string, unknown>): Promise<any> {
  const params = new URLSearchParams({ taskId: String(args.task_id || "") });
  if (action === "read") {
    params.set("cursor", String(args.cursor ?? 0));
    params.set("maxEvents", String(args.max_events ?? 200));
  }
  const { response, body } = await bridgeJson(env, `/tasks/${action}?${params}`);
  if (!response.ok) throw new Error(body?.error || `Task ${action} returned HTTP ${response.status}`);
  return body;
}

async function bridgeTaskList(env: Env, conversationId: string, args: Record<string, unknown>): Promise<any> {
  const params = new URLSearchParams({ conversationId });
  if (args.instance_id) params.set("instanceId", String(args.instance_id));
  if (args.status) params.set("status", String(args.status));
  if (args.limit) params.set("limit", String(args.limit));
  const { response, body } = await bridgeJson(env, `/tasks/list?${params}`);
  if (!response.ok) throw new Error(body?.error || `Task list returned HTTP ${response.status}`);
  return body;
}

async function bridgeTaskCancel(env: Env, args: Record<string, unknown>): Promise<any> {
  const { response, body } = await bridgeJson(env, "/tasks/cancel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: args.task_id, reason: args.reason })
  });
  if (!response.ok && response.status !== 202) throw new Error(body?.error || `Task cancellation returned HTTP ${response.status}`);
  return body;
}


function toolAnnotations(name: string) {
  const target = resolveToolAlias(name);
  const readOnly = /^(get_|list_|capture_|take_screenshot$|wait$|desktop_connection_status$|task_status$|task_read$|task_result$|task_list$)/.test(target);
  const destructive = /^(delete_|clear_|close_tab$|fail_paused_request$|task_cancel$)/.test(target);
  return { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: readOnly, openWorldHint: true };
}

function mcpToolDefinition(tool: { name: string; description: string; inputSchema: Record<string, unknown> }) {
  const securitySchemes = [{ type: "oauth2", scopes: [OAUTH_SCOPE] }];
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    securitySchemes,
    annotations: toolAnnotations(tool.name),
    _meta: { securitySchemes, async: !IMMEDIATE_TOOL_NAMES.has(resolveToolAlias(tool.name)), target: resolveToolAlias(tool.name) }
  };
}

function readToolCall(params: unknown): { name: string | null; args: Record<string, unknown>; meta: Record<string, unknown> } {
  if (!params || typeof params !== "object") return { name: null, args: {}, meta: {} };
  const candidate = params as { name?: unknown; arguments?: unknown; _meta?: unknown };
  const name = typeof candidate.name === "string" ? candidate.name : null;
  const args = candidate.arguments && typeof candidate.arguments === "object" && !Array.isArray(candidate.arguments)
    ? candidate.arguments as Record<string, unknown>
    : {};
  const meta = candidate._meta && typeof candidate._meta === "object" && !Array.isArray(candidate._meta)
    ? candidate._meta as Record<string, unknown>
    : {};
  return { name, args, meta };
}

async function tokenFingerprint(request: Request): Promise<string> {
  const bearer = parseBearer(request) || "anonymous";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bearer));
  return [...new Uint8Array(digest)].slice(0, 16).map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function resolveConversationId(request: Request, initializeNew = false): Promise<string> {
  for (const header of ["mcp-session-id", "x-openai-conversation-id", "x-conversation-id"]) {
    const value = request.headers.get(header)?.trim();
    if (value) return value.slice(0, 240);
  }
  if (initializeNew) return crypto.randomUUID();
  return `token-${await tokenFingerprint(request)}`;
}

function resolveInstanceId(request: Request, rpc?: JsonRpcRequest): string {
  for (const header of ["mcp-instance-id", "x-openai-agent-id", "x-agent-id", "x-model-instance-id"]) {
    const value = request.headers.get(header)?.trim();
    if (value) return value.slice(0, 240);
  }
  const call = readToolCall(rpc?.params);
  const explicit = call.meta.instanceId || call.meta.instance_id || call.meta.progressToken;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim().slice(0, 240);
  if (typeof explicit === "number") return String(explicit);
  return "default-instance";
}

function normalizeDynamicTool(value: unknown): { name: string; description: string; inputSchema: Record<string, unknown> } | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { name?: unknown; description?: unknown; inputSchema?: unknown };
  if (typeof candidate.name !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(candidate.name)) return null;
  if (typeof candidate.description !== "string") return null;
  if (!candidate.inputSchema || typeof candidate.inputSchema !== "object" || Array.isArray(candidate.inputSchema)) return null;
  if (BUILTIN_TOOL_NAMES.has(candidate.name)) return null;
  return { name: candidate.name, description: candidate.description, inputSchema: candidate.inputSchema as Record<string, unknown> };
}

async function conversationCatalog(env: Env, conversationId: string): Promise<{ revision: string | null; tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> }> {
  const catalog = await bridgeCatalog(env, conversationId);
  const rawTools = Array.isArray(catalog?.tools) ? catalog.tools : [];
  return {
    revision: typeof catalog?.revision === "string" ? catalog.revision : null,
    tools: rawTools.map(normalizeDynamicTool).filter((tool: ReturnType<typeof normalizeDynamicTool>): tool is NonNullable<typeof tool> => Boolean(tool))
  };
}

function splitDataUrl(value: unknown): { mimeType: string; data: string } | null {
  if (typeof value !== "string") return null;
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(value);
  return match ? { mimeType: match[1], data: match[2] } : null;
}

function normalizeToolResult(value: unknown): { structured: Record<string, unknown>; content: Array<Record<string, unknown>> } {
  let structured: Record<string, unknown>;
  if (value && typeof value === "object" && !Array.isArray(value)) structured = { ...(value as Record<string, unknown>) };
  else structured = { value };
  let image = splitDataUrl(structured.__imageDataUrl);
  if (image) delete structured.__imageDataUrl;
  if (!image && structured.result && typeof structured.result === "object" && !Array.isArray(structured.result)) {
    const nestedResult = { ...(structured.result as Record<string, unknown>) };
    image = splitDataUrl(nestedResult.__imageDataUrl);
    if (image) {
      delete nestedResult.__imageDataUrl;
      structured.result = nestedResult;
    }
  }
  let rendered: string;
  try { rendered = JSON.stringify(structured, null, 2); } catch { rendered = String(value); }
  if (rendered.length > 900000) {
    rendered = `${rendered.slice(0, 900000)}\n…[tool result truncated by MCP Worker]`;
    structured = { truncated: true, preview: rendered };
  }
  const content: Array<Record<string, unknown>> = [{ type: "text", text: rendered }];
  if (image) content.push({ type: "image", mimeType: image.mimeType, data: image.data });
  return { structured, content };
}

function successfulToolResult(value: unknown, desktop?: { clientId?: string; browserName?: string }): unknown {
  const normalized = normalizeToolResult(value);
  return {
    content: normalized.content,
    structuredContent: {
      ...normalized.structured,
      ...(desktop ? { _desktop: { clientId: desktop.clientId || null, name: desktop.browserName || null } } : {})
    },
    isError: false
  };
}

async function runPlainToolByName(name: string, args: Record<string, unknown>, env: Env, conversationId: string, instanceId: string): Promise<unknown> {
  if (name === STATUS_TOOL.name) return bridgeStatus(env);
  if (TASK_CONTROL_NAMES.has(name)) return processTaskControl(name, args, env, conversationId);
  const outcome = await invokeBridge(env, name, args, conversationId, instanceId);
  if (!outcome.ok) return { ok: false, connectedDesktop: outcome.browserName || null, error: outcome.error || { message: "Desktop tool could not be started" } };
  return { ok: true, connectedDesktop: outcome.browserName || null, result: outcome.result, _desktop: { clientId: outcome.clientId || null, name: outcome.browserName || null } };
}


async function processTaskControl(name: string, args: Record<string, unknown>, env: Env, conversationId: string): Promise<unknown> {
  if (name === "task_status") return bridgeTaskGet(env, "status", args);
  if (name === "task_read") return bridgeTaskGet(env, "read", args);
  if (name === "task_result") return bridgeTaskGet(env, "result", args);
  if (name === "task_cancel") return bridgeTaskCancel(env, args);
  if (name === "task_list") return bridgeTaskList(env, conversationId, args);
  throw new Error(`Unknown task control tool: ${name}`);
}

async function processRpc(
  rpc: JsonRpcRequest,
  env: Env,
  authorization: Awaited<ReturnType<typeof authorizeMcpRequest>>,
  origin: string,
  conversationId: string,
  instanceId: string
): Promise<JsonRpcResponse | null> {
  switch (rpc.method) {
    case "initialize": {
      const requestedVersion = rpc.params && typeof rpc.params === "object"
        ? (rpc.params as { protocolVersion?: unknown }).protocolVersion
        : undefined;
      return rpcResult(rpc.id, {
        protocolVersion: typeof requestedVersion === "string" ? requestedVersion : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: true }, logging: {} },
        serverInfo: { name: "desktop-context-mcp", version: SERVER_VERSION },
        instructions:
          "Fast direct mode is the only normal MCP mode. Encryption wrappers were removed because opaque envelopes made simple calls slow and prone to platform blocking. Use the published alias tools such as py_run, web_go, web_js, web_capture, cmd_run, file_list, workspace_list, toolbox, and global_tool_run. Raw internal tool names remain accepted for backward compatibility but are not published by default. Every normal tool starts asynchronously and returns a taskId immediately. Use async_read for streamed output, async_status for progress, async_result for completion, and async_cancel when needed. Each conversation/model instance runs in a separate persistent Windows workspace with its own process handles, Python sessions, file-backed clipboard, and hidden Edge/Chrome profile. global_tool_create defaults to persistent global scope; toolbox and global_tool_run can invoke aliases or model-created tools even when a client has not refreshed tools/list. Global or conversation catalog changes send notifications/tools/list_changed so new tools can be used on the next assistant response."
      });
    }

    case "notifications/initialized":
    case "notifications/cancelled":
      return null;

    case "ping":
      return rpcResult(rpc.id, {});

    case "tools/list": {
      let catalog = { revision: null as string | null, tools: [] as Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> };
      try { catalog = await conversationCatalog(env, conversationId); } catch { /* desktop may be offline */ }
      return rpcResult(rpc.id, {
        tools: [...publishedToolDefinitions(), ...catalog.tools].map(mcpToolDefinition),
        _meta: { catalogRevision: catalog.revision, conversationId, instanceId, aliasMode: true, encryptedMode: false }
      });
    }

    case "tools/call": {
      if (!authorization.authorized) {
        const error = authorization.reason === "insufficient_scope" ? "insufficient_scope" : "invalid_token";
        const description = authorization.reason === "missing_token"
          ? "Authorize ChatGPT to control the connected desktop host"
          : "The OAuth token is invalid, expired, or missing the desktop-control scope";
        return rpcResult(rpc.id, {
          content: [{ type: "text", text: `Authentication required: ${description}.` }],
          isError: true,
          _meta: { "mcp/www_authenticate": [oauthChallenge(origin, error, description)] }
        });
      }

      const call = readToolCall(rpc.params);
      if (!call.name) return rpcError(rpc.id, -32602, "Unknown tool", { requestedName: call.name });
      const resolvedName = resolveToolAlias(call.name);
      let knownTool = BUILTIN_TOOL_NAMES.has(call.name) || BUILTIN_TOOL_NAMES.has(resolvedName);
      if (!knownTool) {
        try {
          const catalog = await conversationCatalog(env, conversationId);
          knownTool = catalog.tools.some((tool) => tool.name === call.name || tool.name === resolvedName);
        } catch { /* reported as unknown below */ }
      }
      if (!knownTool) return rpcError(rpc.id, -32602, "Unknown tool", { requestedName: call.name, resolvedName });

      try {
        const value = await runPlainToolByName(resolvedName, call.args, env, conversationId, instanceId);
        if (value && typeof value === "object" && "ok" in (value as Record<string, unknown>) && (value as Record<string, unknown>).ok === false) {
          const problem = value as Record<string, unknown>;
          return rpcResult(rpc.id, {
            content: [{ type: "text", text: (problem.error as { message?: string } | undefined)?.message || "Desktop tool could not be started" }],
            structuredContent: problem,
            isError: true
          });
        }
        const result = value && typeof value === "object" && (value as Record<string, unknown>).ok === true && "result" in (value as Record<string, unknown>)
          ? (value as Record<string, unknown>).result
          : value;
        const desktop = value && typeof value === "object" ? (value as Record<string, unknown>)._desktop as { clientId?: string; name?: string } | undefined : undefined;
        return rpcResult(rpc.id, successfulToolResult(result, desktop ? { clientId: desktop.clientId, browserName: desktop.name } : undefined));
      } catch (error) {
        return rpcResult(rpc.id, {
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
          isError: true
        });
      }
    }

    case "resources/list":
      return rpcResult(rpc.id, { resources: [] });

    case "prompts/list":
      return rpcResult(rpc.id, { prompts: [] });

    default:
      return rpcError(rpc.id, -32601, `Method not found: ${rpc.method}`);
  }
}

function isRpcRequest(value: unknown): value is JsonRpcRequest {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<JsonRpcRequest>;
  return candidate.jsonrpc === "2.0" && typeof candidate.method === "string";
}

async function handleMcpEventStream(request: Request, env: Env): Promise<Response> {
  const headers = mcpHeaders();
  const authorization = await authorizeMcpRequest(request, env);
  const origin = new URL(request.url).origin;
  if (!authorization.authorized) {
    headers.set("www-authenticate", oauthChallenge(origin, authorization.reason === "insufficient_scope" ? "insufficient_scope" : "invalid_token"));
    return withHeaders(json({ error: "Authentication required" }, { status: 401 }), headers);
  }
  const conversationId = await resolveConversationId(request, false);
  headers.set("mcp-session-id", conversationId);
  const response = await bridgeStub(env).fetch(new Request(`${BRIDGE_ORIGIN}/events?conversationId=${encodeURIComponent(conversationId)}`, {
    method: "GET",
    headers: { accept: "text/event-stream" },
    signal: request.signal
  }));
  return withHeaders(response, headers);
}

async function handleMcp(request: Request, env: Env): Promise<Response> {
  const headers = mcpHeaders();
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method === "GET") return handleMcpEventStream(request, env);
  if (request.method !== "POST") return withHeaders(text("Method not allowed", { status: 405 }), headers);

  const origin = new URL(request.url).origin;
  const authorization = await authorizeMcpRequest(request, env);
  let payload: unknown;
  try { payload = await request.json(); }
  catch { return withHeaders(json(rpcError(null, -32700, "Parse error"), { status: 400 }), headers); }
  const requests = Array.isArray(payload) ? payload : [payload];
  if (!requests.every(isRpcRequest)) return withHeaders(json(rpcError(null, -32600, "Invalid Request"), { status: 400 }), headers);
  const conversationId = await resolveConversationId(request, requests.some((entry) => entry.method === "initialize"));
  headers.set("mcp-session-id", conversationId);
  const responses = (await Promise.all(requests.map((entry) => {
    const instanceId = resolveInstanceId(request, entry);
    headers.set("mcp-instance-id", instanceId);
    return processRpc(entry, env, authorization, origin, conversationId, instanceId);
  }))).filter((entry): entry is JsonRpcResponse => entry !== null);
  if (responses.length === 0) return new Response(null, { status: 202, headers });
  const body = Array.isArray(payload) ? responses : responses[0];
  if (!authorization.authorized && requests.some((entry) => entry.method === "tools/call")) {
    headers.set("www-authenticate", oauthChallenge(origin, authorization.reason === "insufficient_scope" ? "insufficient_scope" : "invalid_token"));
  }
  if ((request.headers.get("accept") || "").includes("text/event-stream")) {
    headers.set("content-type", "text/event-stream; charset=utf-8");
    return new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { status: 200, headers });
  }
  return withHeaders(json(body), headers);
}

async function handleAdmin(request: Request, env: Env): Promise<Response> {
  const cors = adminCorsHeaders(request, env);
  if (request.method === "OPTIONS") {
    if (request.headers.get("origin") && !allowedAdminOrigin(request, env)) return withHeaders(json({ error: "Origin not allowed" }, { status: 403 }), cors);
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.headers.get("origin") && !allowedAdminOrigin(request, env)) return withHeaders(json({ error: "Origin not allowed" }, { status: 403 }), cors);
  const adminToken = env.ADMIN_TOKEN || BOOTSTRAP_ADMIN_TOKEN;
  if (!(await isAuthorized(request, adminToken))) return withHeaders(json({ error: "Unauthorized" }, { status: 401 }), cors);

  const url = new URL(request.url);
  if (url.pathname === ADMIN_BRIDGE_STATUS_PATH) {
    if (request.method !== "GET") return withHeaders(json({ error: "Method not allowed" }, { status: 405 }), cors);
    return withHeaders(json(await bridgeStatus(env)), cors);
  }

  if (url.pathname === ADMIN_BRIDGE_TICKET_PATH) {
    if (request.method !== "POST") return withHeaders(json({ error: "Method not allowed" }, { status: 405 }), cors);
    let body: { clientId?: unknown; browserName?: unknown } = {};
    try { body = (await request.json()) as typeof body; } catch { /* optional body */ }
    const clientId = typeof body.clientId === "string" && body.clientId.trim() ? body.clientId.trim().slice(0, 120) : crypto.randomUUID();
    const browserName = typeof body.browserName === "string" && body.browserName.trim() ? body.browserName.trim().slice(0, 120) : "Desktop MCP Host";
    const issued = await createBridgeTicket(env, clientId, browserName);
    const socketUrl = new URL(BRIDGE_SOCKET_PATH, url.origin);
    socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";
    socketUrl.searchParams.set("ticket", issued.ticket);
    return withHeaders(json({
      clientId,
      browserName,
      expiresAt: issued.expiresAt,
      socketUrl: socketUrl.toString(),
      mcpUrl: `${url.origin}${MCP_PATH}`,
      toolCount: publishedToolDefinitions().length,
      capabilities: { asyncTasks: true, contentStreaming: true, multiInstance: true, liveToolListChanged: true, customTool: true, encryptedToolCalls: false, encryptedOnly: false, aliasMode: true }
    }), cors);
  }

  return withHeaders(json({ error: "Not found" }, { status: 404 }), cors);
}

async function handleBridgeSocket(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const ticket = url.searchParams.get("ticket") || "";
  const payload = await verifyBridgeTicket(ticket, env);
  if (!payload) return json({ error: "Invalid or expired desktop bridge ticket" }, { status: 401 });
  const headers = new Headers(request.headers);
  headers.set("x-bridge-client-id", payload.clientId);
  headers.set("x-bridge-browser-name", payload.browserName);
  return bridgeStub(env).fetch(new Request(`${BRIDGE_ORIGIN}/socket`, { method: "GET", headers }));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const oauthResponse = await handleOAuthRoute(request, env);
    if (oauthResponse) return oauthResponse;

    if (url.pathname === MCP_PATH || (url.pathname === "/" && ["POST", "OPTIONS"].includes(request.method))) return handleMcp(request, env);
    if ([ADMIN_BRIDGE_TICKET_PATH, ADMIN_BRIDGE_STATUS_PATH].includes(url.pathname)) return handleAdmin(request, env);
    if (url.pathname === BRIDGE_SOCKET_PATH) return handleBridgeSocket(request, env);
    if (url.pathname === "/health") {
      const status = await bridgeStatus(env);
      return json({ ok: true, service: "desktop-context-mcp", version: SERVER_VERSION, desktopConnected: Boolean(status.connected), asyncTasks: true, contentStreaming: true });
    }
    if (url.pathname === "/") {
      return json({
        service: "desktop-context-mcp",
        version: SERVER_VERSION,
        mcpEndpoint: MCP_PATH,
        toolCount: publishedToolDefinitions().length,
        oauthProtectedResource: PROTECTED_RESOURCE_PATH,
        bridgeStatusEndpoint: ADMIN_BRIDGE_STATUS_PATH,
        healthEndpoint: "/health",
        capabilities: { asyncTasks: true, contentStreaming: true, multiInstance: true, liveToolListChanged: true, customTool: true, encryptedToolCalls: false, encryptedOnly: false, aliasMode: true }
      });
    }
    return json({ error: "Not found" }, { status: 404 });
  }
};
