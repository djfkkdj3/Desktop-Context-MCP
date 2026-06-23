import assert from "node:assert/strict";
import test from "node:test";
import { BridgeClient } from "../core/bridge-client.mjs";
import { normalizeConfig, normalizeWorkerUrl } from "../core/config-store.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test("desktop configuration normalizes copied MCP and bridge URLs", () => {
  assert.equal(normalizeWorkerUrl("https://demo.example.workers.dev/mcp?x=1#fragment"), "https://demo.example.workers.dev");
  assert.equal(normalizeWorkerUrl("https://demo.example.workers.dev/admin/bridge-ticket/"), "https://demo.example.workers.dev");
  const config = normalizeConfig({ workerUrl: "https://demo.example/mcp", accessKey: " secret ", desktopName: " Workstation " });
  assert.equal(config.workerUrl, "https://demo.example");
  assert.equal(config.accessKey, "secret");
  assert.equal(config.desktopName, "Workstation");
  assert.ok(config.clientId);
});

test("desktop bridge accepts tools immediately and streams task lifecycle", async () => {
  const messages = [];
  const executor = {
    browser: { state: async () => ({ webContentsId: 1, title: "Built in", url: "https://example.test", loading: false }) },
    execute: async (name, args, context) => {
      context.onStream("stdout", "first\n");
      await tick();
      context.onStream("stdout", "second\n");
      return { name, args, context: { conversationId: context.conversationId, instanceId: context.instanceId }, value: 42 };
    }
  };
  const bridge = new BridgeClient({
    configStore: { load: async () => ({}), save: async () => ({}) },
    executor,
    onState: () => {},
    onActivity: () => {}
  });
  bridge.socket = { readyState: WebSocket.OPEN, send: (value) => messages.push(JSON.parse(value)) };
  await bridge.executeRemoteCall({
    type: "tool.call",
    id: "call-1",
    taskId: "task-1",
    name: "python_execute",
    arguments: { code: "print(42)" },
    conversationId: "conversation-42",
    instanceId: "model-a"
  });

  const accepted = messages.find((message) => message.type === "tool.result");
  assert.equal(accepted.ok, true);
  assert.equal(accepted.result.accepted, true);
  assert.equal(accepted.result.taskId, "task-1");
  assert.equal(accepted.result.instanceId, "model-a");

  await tick();
  await tick();
  const events = messages.filter((message) => message.type === "task.event" || message.type === "task.done");
  assert.ok(events.some((event) => event.kind === "started"));
  assert.deepEqual(events.filter((event) => event.kind === "content").map((event) => event.data), ["first\n", "second\n"]);
  const completed = events.find((event) => event.kind === "completed");
  assert.equal(completed.result.value, 42);
  assert.equal(completed.instanceId, "model-a");
});

test("two model instances start concurrently on one bridge connection", async () => {
  const messages = [];
  const started = [];
  const releases = new Map();
  const executor = {
    browser: { state: async () => null },
    execute: async (_name, _args, context) => {
      started.push(context.instanceId);
      await new Promise((resolve) => releases.set(context.instanceId, resolve));
      return { instanceId: context.instanceId };
    }
  };
  const bridge = new BridgeClient({
    configStore: { load: async () => ({}), save: async () => ({}) },
    executor,
    onState: () => {},
    onActivity: () => {}
  });
  bridge.socket = { readyState: WebSocket.OPEN, send: (value) => messages.push(JSON.parse(value)) };

  await Promise.all([
    bridge.executeRemoteCall({ type: "tool.call", id: "a", taskId: "task-a", name: "python_execute", arguments: {}, conversationId: "shared", instanceId: "model-a" }),
    bridge.executeRemoteCall({ type: "tool.call", id: "b", taskId: "task-b", name: "python_execute", arguments: {}, conversationId: "shared", instanceId: "model-b" })
  ]);
  await tick();
  assert.deepEqual(new Set(started), new Set(["model-a", "model-b"]));
  assert.equal(messages.filter((message) => message.type === "tool.result").length, 2);

  releases.get("model-a")();
  releases.get("model-b")();
  await tick();
  assert.equal(messages.filter((message) => message.type === "task.done" && message.kind === "completed").length, 2);
});

test("desktop bridge resynchronizes retained task events after reconnect", async () => {
  const messages = [];
  let release;
  const executor = {
    browser: { state: async () => null },
    execute: async (_name, _args, context) => {
      context.onStream("stdout", "retained\n");
      await new Promise((resolve) => { release = resolve; });
      return { restored: true };
    }
  };
  const bridge = new BridgeClient({
    configStore: { load: async () => ({}), save: async () => ({}) },
    executor,
    onState: () => {},
    onActivity: () => {}
  });
  bridge.socket = { readyState: WebSocket.OPEN, send: (value) => messages.push(JSON.parse(value)) };
  await bridge.executeRemoteCall({ type: "tool.call", id: "sync-call", taskId: "sync-task", name: "python_execute", arguments: {}, conversationId: "sync-conversation", instanceId: "model-a" });
  await tick();

  messages.length = 0;
  bridge.syncTasks();
  const runningSync = messages.find((message) => message.type === "task.sync");
  assert.equal(runningSync.task.taskId, "sync-task");
  assert.equal(runningSync.task.status, "running");
  assert.ok(runningSync.task.events.some((event) => event.kind === "content" && event.data === "retained\n"));

  release();
  await tick();
  messages.length = 0;
  bridge.syncTasks();
  const completedSync = messages.find((message) => message.type === "task.sync");
  assert.equal(completedSync.task.status, "completed");
  assert.deepEqual(completedSync.task.result, { restored: true });
});

test("disconnect button path cancels reconnect state and leaves bridge disconnected", () => {
  const states = [];
  const bridge = new BridgeClient({
    configStore: { load: async () => ({}), save: async () => ({}) },
    executor: { browser: { state: async () => null }, execute: async () => ({}) },
    onState: (state) => states.push(state),
    onActivity: () => {}
  });
  bridge.socket = { readyState: WebSocket.OPEN, closeCode: null, closeReason: null, close(code, reason) { this.closeCode = code; this.closeReason = reason; } };
  const tokenBefore = bridge.connectionToken;
  const state = bridge.disconnect();
  assert.equal(state.connected, false);
  assert.equal(state.status, "disconnected");
  assert.equal(bridge.socket, null);
  assert.equal(bridge.stopped, true);
  assert.equal(bridge.connectionToken, tokenBefore + 1);
  assert.ok(states.at(-1));
  assert.equal(states.at(-1).connected, false);
});
