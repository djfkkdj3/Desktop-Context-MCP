import assert from "node:assert/strict";
import test from "node:test";
import worker, { FollowUpConfigStore } from "../src/index.ts";
import { verifyBridgeTicket } from "../src/bridge-auth.ts";
import { DESKTOP_TOOL_DEFINITIONS } from "../src/desktop-tools.generated.ts";
import type {
  DurableObjectIdLike,
  DurableObjectNamespaceLike,
  DurableObjectStorageLike,
  DurableObjectStubLike,
  Env
} from "../src/types.ts";

class MemoryStorage implements DurableObjectStorageLike {
  private readonly values = new Map<string, unknown>();
  async get<T = unknown>(key: string): Promise<T | undefined> { return this.values.get(key) as T | undefined; }
  async put<T = unknown>(key: string, value: T): Promise<void> { this.values.set(key, structuredClone(value)); }
  async delete(key: string): Promise<boolean> { return this.values.delete(key); }
}

class MemoryConfigNamespace implements DurableObjectNamespaceLike {
  private readonly object = new FollowUpConfigStore({ storage: new MemoryStorage() });
  idFromName(name: string): DurableObjectIdLike { return { name }; }
  get(_id: DurableObjectIdLike): DurableObjectStubLike { return { fetch: (request: Request) => this.object.fetch(request) }; }
}

class MemoryBridgeNamespace implements DurableObjectNamespaceLike {
  connected = true;
  readonly invocations: any[] = [];
  dynamicTools: any[] = [];
  readonly tasks = new Map<string, any>();
  idFromName(name: string): DurableObjectIdLike { return { name }; }
  get(_id: DurableObjectIdLike): DurableObjectStubLike {
    return { fetch: async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/status") {
        return Response.json({
          connected: this.connected,
          clients: this.connected ? [{ clientId: "desktop-1", browserName: "Test Desktop", toolCount: 63, activeTaskCount: 0 }] : [],
          pendingCalls: 0,
          activeTasks: 0
        });
      }
      if (url.pathname === "/catalog") {
        return Response.json({ conversationId: url.searchParams.get("conversationId"), revision: "revision-1", count: this.dynamicTools.length, tools: this.dynamicTools });
      }
      if (url.pathname === "/invoke") {
        const call = await request.json() as any;
        this.invocations.push(call);
        if (!this.connected) return Response.json({ ok: false, error: { message: "No desktop application is connected" } }, { status: 503 });
        const task = {
          accepted: true,
          taskId: call.taskId,
          invocationId: call.id,
          conversationId: call.conversationId,
          instanceId: call.instanceId,
          tool: call.name,
          status: "queued",
          createdAt: new Date().toISOString(),
          startedAt: null,
          finishedAt: null,
          updatedAt: new Date().toISOString(),
          nextCursor: 0,
          streamTool: "task_read",
          statusTool: "task_status",
          resultTool: "task_result",
          cancelTool: "task_cancel"
        };
        this.tasks.set(task.taskId, {
          ...task,
          status: "running",
          events: [{ sequence: 1, kind: "content", stream: "stdout", data: "hello\n" }],
          result: { executed: call.name, arguments: call.arguments },
          ready: false
        });
        return Response.json({ ok: true, result: task, clientId: "desktop-1", browserName: "Test Desktop" }, { status: 202 });
      }
      if (url.pathname === "/tasks/status") {
        const task = this.tasks.get(url.searchParams.get("taskId") || "");
        return task ? Response.json({ ...task, events: undefined, result: undefined }) : Response.json({ error: "Unknown task" }, { status: 404 });
      }
      if (url.pathname === "/tasks/read") {
        const task = this.tasks.get(url.searchParams.get("taskId") || "");
        return task ? Response.json({ taskId: task.taskId, status: task.status, events: task.events, nextCursor: 1, finished: false }) : Response.json({ error: "Unknown task" }, { status: 404 });
      }
      if (url.pathname === "/tasks/result") {
        const task = this.tasks.get(url.searchParams.get("taskId") || "");
        return task ? Response.json({ taskId: task.taskId, status: task.status, ready: task.ready, ...(task.ready ? { result: task.result } : {}) }) : Response.json({ error: "Unknown task" }, { status: 404 });
      }
      if (url.pathname === "/tasks/list") {
        const conversationId = url.searchParams.get("conversationId");
        const instanceId = url.searchParams.get("instanceId");
        const tasks = [...this.tasks.values()].filter((task) => task.conversationId === conversationId && (!instanceId || task.instanceId === instanceId));
        return Response.json({ conversationId, instanceId, count: tasks.length, tasks });
      }
      if (url.pathname === "/tasks/cancel") {
        const body = await request.json() as any;
        const task = this.tasks.get(body.taskId);
        if (!task) return Response.json({ error: "Unknown task" }, { status: 404 });
        task.status = "cancelled";
        return Response.json({ cancellationRequested: true, taskId: body.taskId, status: "running" }, { status: 202 });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    }};
  }
}

function env(overrides: Partial<Env> = {}): Env {
  return {
    CONFIG_STORE: new MemoryConfigNamespace(),
    BROWSER_BRIDGE: new MemoryBridgeNamespace(),
    ADMIN_TOKEN: "admin-secret",
    MCP_AUTH_TOKEN: "mcp-secret",
    OAUTH_SIGNING_KEY: "oauth-signing-secret-for-tests",
    BRIDGE_SIGNING_KEY: "bridge-signing-secret-for-tests",
    ALLOWED_ADMIN_ORIGINS: "file://",
    ...overrides
  };
}

async function rpc(
  testEnv: Env,
  method: string,
  params: unknown = {},
  token: string | null = "mcp-secret",
  extraHeaders: Record<string, string> = {}
) {
  const response = await worker.fetch(new Request("https://worker.example/mcp", {
    method: "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", accept: "application/json", ...extraHeaders },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  }), testEnv);
  return { response, body: await response.json() as any };
}

test("Worker publishes alias controls and hides raw/removed wrappers", async () => {
  const initialized = await rpc(env(), "initialize", { protocolVersion: "2025-03-26" });
  assert.equal(initialized.body.result.serverInfo.name, "desktop-context-mcp");
  assert.equal(initialized.body.result.serverInfo.version, "4.5.4");
  assert.equal(initialized.body.result.capabilities.tools.listChanged, true);
  const listed = await rpc(env(), "tools/list");
  assert.equal(listed.body.result.tools.length, DESKTOP_TOOL_DEFINITIONS.length + 6);
  const names = new Set(listed.body.result.tools.map((tool: any) => tool.name));
  for (const name of ["connection_status", "async_status", "async_read", "async_result", "async_cancel", "async_list", "toolbox", "global_tool_create", "global_tool_list", "global_tool_run", "py_run", "web_go", "cmd_run"]) assert.ok(names.has(name), `missing ${name}`);
  for (const hidden of ["encryption_exchange", "encrypted_tool", "shell_execute", "python_execute", "browser_get_state"]) assert.equal(names.has(hidden), false, `${hidden} should not be published`);
  assert.deepEqual(listed.body.result.tools.find((tool: any) => tool.name === "py_run").securitySchemes, [{ type: "oauth2", scopes: ["desktop.control"] }]);
  assert.equal(listed.body.result._meta.catalogRevision, "revision-1");
  assert.equal(listed.body.result._meta.aliasMode, true);
  assert.equal(listed.body.result._meta.encryptedMode, false);
});

test("Worker returns an asynchronous task handle instead of waiting for Python", async () => {
  const bridge = new MemoryBridgeNamespace();
  const called = await rpc(
    env({ BROWSER_BRIDGE: bridge }),
    "tools/call",
    { name: "py_run", arguments: { code: "print(42)" } },
    "mcp-secret",
    { "mcp-session-id": "conversation-1", "mcp-instance-id": "model-a" }
  );
  assert.equal(called.body.result.isError, false);
  assert.equal(called.body.result.structuredContent.accepted, true);
  assert.equal(called.body.result.structuredContent.status, "queued");
  assert.equal(called.body.result.structuredContent.instanceId, "model-a");
  assert.equal(called.body.result.structuredContent._desktop.name, "Test Desktop");
  assert.deepEqual(bridge.invocations[0].arguments, { code: "print(42)" });
  assert.equal(bridge.invocations[0].conversationId, "conversation-1");
  assert.equal(bridge.invocations[0].instanceId, "model-a");
});

test("task controls read streaming events and return without waiting", async () => {
  const bridge = new MemoryBridgeNamespace();
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const started = await rpc(testEnv, "tools/call", { name: "cmd_run", arguments: { command: "echo hello" } }, "mcp-secret", { "mcp-session-id": "conversation-task" });
  const taskId = started.body.result.structuredContent.taskId;

  const status = await rpc(testEnv, "tools/call", { name: "async_status", arguments: { task_id: taskId } }, "mcp-secret", { "mcp-session-id": "conversation-task" });
  assert.equal(status.body.result.structuredContent.status, "running");

  const streamed = await rpc(testEnv, "tools/call", { name: "async_read", arguments: { task_id: taskId, cursor: 0 } }, "mcp-secret", { "mcp-session-id": "conversation-task" });
  assert.equal(streamed.body.result.structuredContent.events[0].stream, "stdout");
  assert.equal(streamed.body.result.structuredContent.events[0].data, "hello\n");

  const result = await rpc(testEnv, "tools/call", { name: "async_result", arguments: { task_id: taskId } }, "mcp-secret", { "mcp-session-id": "conversation-task" });
  assert.equal(result.body.result.structuredContent.ready, false);

  const cancelled = await rpc(testEnv, "tools/call", { name: "async_cancel", arguments: { task_id: taskId } }, "mcp-secret", { "mcp-session-id": "conversation-task" });
  assert.equal(cancelled.body.result.structuredContent.cancellationRequested, true);
});

test("desktop connection status is handled synchronously by the Worker", async () => {
  const called = await rpc(env(), "tools/call", { name: "connection_status", arguments: {} });
  assert.equal(called.body.result.isError, false);
  assert.equal(called.body.result.structuredContent.connected, true);
});

test("bridge tickets advertise asynchronous capabilities", async () => {
  const testEnv = env();
  const response = await worker.fetch(new Request("https://worker.example/admin/bridge-ticket", {
    method: "POST",
    headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
    body: JSON.stringify({ clientId: "client-1", browserName: "Aaron Desktop" })
  }), testEnv);
  assert.equal(response.status, 200);
  const body = await response.json() as any;
  assert.equal(body.toolCount, DESKTOP_TOOL_DEFINITIONS.length + 6);
  assert.equal(body.capabilities.contentStreaming, true);
  const ticket = new URL(body.socketUrl).searchParams.get("ticket")!;
  const payload = await verifyBridgeTicket(ticket, testEnv);
  assert.equal(payload?.typ, "desktop-bridge");
  assert.equal(payload?.browserName, "Aaron Desktop");
});

test("unauthenticated calls are challenged for desktop.control", async () => {
  const called = await rpc(env({ MCP_AUTH_TOKEN: undefined }), "tools/call", { name: "host_info", arguments: {} }, null);
  assert.equal(called.body.result.isError, true);
  assert.match(called.body.result._meta["mcp/www_authenticate"][0], /desktop\.control/);
});

test("Worker publishes and directly starts conversation-created tools from the live catalog", async () => {
  const bridge = new MemoryBridgeNamespace();
  bridge.dynamicTools = [{
    name: "summarize_local_data",
    description: "Summarize cached local data.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false }
  }];
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const headers = { "mcp-session-id": "conversation-123", "mcp-instance-id": "model-summary" };
  const listed = await rpc(testEnv, "tools/list", {}, "mcp-secret", headers);
  assert.ok(listed.body.result.tools.some((tool: any) => tool.name === "summarize_local_data"));

  const called = await rpc(testEnv, "tools/call", { name: "summarize_local_data", arguments: { path: "data.json" } }, "mcp-secret", headers);
  assert.equal(called.body.result.isError, false);
  assert.equal(called.body.result.structuredContent.accepted, true);
  const direct = bridge.invocations.find((entry) => entry.name === "summarize_local_data");
  assert.equal(direct.conversationId, "conversation-123");
  assert.equal(direct.instanceId, "model-summary");
});

test("two model instances can start work concurrently on the same MCP conversation", async () => {
  const bridge = new MemoryBridgeNamespace();
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const [first, second] = await Promise.all([
    rpc(testEnv, "tools/call", { name: "py_run", arguments: { code: "print('a')" } }, "mcp-secret", { "mcp-session-id": "shared", "mcp-instance-id": "model-a" }),
    rpc(testEnv, "tools/call", { name: "py_run", arguments: { code: "print('b')" } }, "mcp-secret", { "mcp-session-id": "shared", "mcp-instance-id": "model-b" })
  ]);
  assert.notEqual(first.body.result.structuredContent.taskId, second.body.result.structuredContent.taskId);
  assert.deepEqual(new Set(bridge.invocations.map((entry) => entry.instanceId)), new Set(["model-a", "model-b"]));

  const listedA = await rpc(testEnv, "tools/call", { name: "async_list", arguments: { instance_id: "model-a" } }, "mcp-secret", { "mcp-session-id": "shared" });
  assert.equal(listedA.body.result.structuredContent.count, 1);
  assert.equal(listedA.body.result.structuredContent.tasks[0].instanceId, "model-a");
});

test("initialize issues distinct MCP conversation session ids", async () => {
  const testEnv = env();
  const first = await rpc(testEnv, "initialize", { protocolVersion: "2025-03-26" });
  const second = await rpc(testEnv, "initialize", { protocolVersion: "2025-03-26" });
  const firstId = first.response.headers.get("mcp-session-id");
  const secondId = second.response.headers.get("mcp-session-id");
  assert.ok(firstId);
  assert.ok(secondId);
  assert.notEqual(firstId, secondId);
  assert.match(first.response.headers.get("access-control-expose-headers") || "", /mcp-session-id/);
});


test("alias tools route to the correct internal target without encrypted wrappers", async () => {
  const bridge = new MemoryBridgeNamespace();
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const headers = { "mcp-session-id": "alias-conversation", "mcp-instance-id": "alias-model" };

  const py = await rpc(testEnv, "tools/call", { name: "py_run", arguments: { code: "print(1)" } }, "mcp-secret", headers);
  const web = await rpc(testEnv, "tools/call", { name: "web_state", arguments: {} }, "mcp-secret", headers);
  const command = await rpc(testEnv, "tools/call", { name: "cmd_run", arguments: { command: "node --version" } }, "mcp-secret", headers);

  assert.equal(py.body.result.isError, false);
  assert.equal(web.body.result.isError, false);
  assert.equal(command.body.result.isError, false);
  assert.deepEqual(bridge.invocations.map((entry) => entry.name), ["python_execute", "browser_get_state", "shell_execute"]);
});

test("raw internal names remain accepted for backward compatibility but are not published", async () => {
  const bridge = new MemoryBridgeNamespace();
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const listed = await rpc(testEnv, "tools/list");
  const names = new Set(listed.body.result.tools.map((tool: any) => tool.name));
  assert.equal(names.has("python_execute"), false);

  const called = await rpc(testEnv, "tools/call", { name: "python_execute", arguments: { code: "print(2)" } }, "mcp-secret");
  assert.equal(called.body.result.isError, false);
  assert.equal(bridge.invocations.at(-1).name, "python_execute");
});

test("encrypted wrapper tools are removed instead of blocking normal work", async () => {
  const bridge = new MemoryBridgeNamespace();
  const testEnv = env({ BROWSER_BRIDGE: bridge });
  const listed = await rpc(testEnv, "tools/list");
  const names = listed.body.result.tools.map((tool: any) => tool.name);
  assert.equal(names.includes("encryption_exchange"), false);
  assert.equal(names.includes("encrypted_tool"), false);

  const called = await rpc(testEnv, "tools/call", { name: "encrypted_tool", arguments: { key_id: "x", iv: "x", ciphertext: "x" } }, "mcp-secret");
  assert.equal(called.body.error.code, -32602);
  assert.equal(bridge.invocations.length, 0);
});
