import assert from "node:assert/strict";
import test from "node:test";
import { BrowserBridge } from "../src/browser-bridge.ts";
import type { DurableObjectStateLike, DurableObjectStorageLike } from "../src/types.ts";

class MemoryStorage implements DurableObjectStorageLike {
  readonly values = new Map<string, unknown>();
  async get<T = unknown>(key: string): Promise<T | undefined> { return this.values.get(key) as T | undefined; }
  async put<T = unknown>(key: string, value: T): Promise<void> { this.values.set(key, structuredClone(value)); }
  async delete(key: string): Promise<boolean> { return this.values.delete(key); }
}

class State implements DurableObjectStateLike {
  storage = new MemoryStorage();
  pending: Promise<unknown>[] = [];
  waitUntil(promise: Promise<unknown>): void { this.pending.push(promise); }
  async flush(): Promise<void> {
    while (this.pending.length) await Promise.allSettled(this.pending.splice(0));
  }
}

class FakeSocket {
  readyState = WebSocket.OPEN;
  sent: any[] = [];
  attachment: any = {
    clientId: "desktop-1",
    browserName: "Test Desktop",
    connectedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  };
  send(value: string): void { this.sent.push(JSON.parse(value)); }
  serializeAttachment(value: unknown): void { this.attachment = value; }
  deserializeAttachment(): unknown { return this.attachment; }
}

test("BrowserBridge persists streamed task events and exposes cursor reads and final results", async () => {
  const state = new State();
  const bridge = new BrowserBridge(state);
  const socket = new FakeSocket();
  const base = {
    taskId: "task-1",
    invocationId: "call-1",
    conversationId: "conversation-1",
    instanceId: "model-a",
    tool: "python_execute"
  };

  bridge.webSocketMessage(socket as any, JSON.stringify({ type: "task.event", ...base, sequence: 1, kind: "started", at: "2026-06-18T00:00:00.000Z", status: "running" }));
  bridge.webSocketMessage(socket as any, JSON.stringify({ type: "task.event", ...base, sequence: 2, kind: "content", at: "2026-06-18T00:00:01.000Z", stream: "stdout", data: "hello\n" }));
  bridge.webSocketMessage(socket as any, JSON.stringify({ type: "task.done", ...base, sequence: 3, kind: "completed", at: "2026-06-18T00:00:02.000Z", status: "completed", result: { answer: 42 } }));
  await state.flush();

  const read = await bridge.fetch(new Request("https://bridge/tasks/read?taskId=task-1&cursor=1"));
  const readBody = await read.json() as any;
  assert.deepEqual(readBody.events.map((event: any) => event.sequence), [2, 3]);
  assert.equal(readBody.events[0].data, "hello\n");
  assert.equal(readBody.nextCursor, 3);
  assert.equal(readBody.finished, true);

  const result = await bridge.fetch(new Request("https://bridge/tasks/result?taskId=task-1"));
  const resultBody = await result.json() as any;
  assert.equal(resultBody.ready, true);
  assert.deepEqual(resultBody.result, { answer: 42 });
  assert.equal(resultBody.instanceId, "model-a");

  const listed = await bridge.fetch(new Request("https://bridge/tasks/list?conversationId=conversation-1&instanceId=model-a"));
  const listedBody = await listed.json() as any;
  assert.equal(listedBody.count, 1);
  assert.equal(listedBody.tasks[0].taskId, "task-1");
});

test("BrowserBridge pushes live tools/list_changed notifications over the MCP event stream", async () => {
  const state = new State();
  const bridge = new BrowserBridge(state);
  const socket = new FakeSocket();
  const controller = new AbortController();
  const response = await bridge.fetch(new Request("https://bridge/events?conversationId=conversation-live", { signal: controller.signal }));
  const reader = response.body!.getReader();
  const initial = await reader.read();
  assert.match(new TextDecoder().decode(initial.value), /event: endpoint/);

  bridge.webSocketMessage(socket as any, JSON.stringify({
    type: "tools.changed",
    conversationId: "conversation-live",
    revision: "revision-2",
    change: { action: "created", tool: { name: "new_tool" } }
  }));
  await state.flush();
  const notice = await reader.read();
  const text = new TextDecoder().decode(notice.value);
  assert.match(text, /notifications\/tools\/list_changed/);

  const revision = await bridge.fetch(new Request("https://bridge/catalog/revision?conversationId=conversation-live"));
  assert.equal((await revision.json() as any).revision, "revision-2");
  controller.abort();
  await reader.cancel();
});

test("BrowserBridge merges reconnect snapshots and preserves concurrent conversation task indexes", async () => {
  const state = new State();
  const bridge = new BrowserBridge(state);
  const socket = new FakeSocket();

  bridge.webSocketMessage(socket as any, JSON.stringify({
    type: "task.sync",
    task: {
      taskId: "sync-task",
      invocationId: "sync-call",
      conversationId: "shared",
      instanceId: "model-a",
      tool: "python_execute",
      status: "completed",
      createdAt: "2026-06-18T00:00:00.000Z",
      startedAt: "2026-06-18T00:00:01.000Z",
      finishedAt: "2026-06-18T00:00:02.000Z",
      updatedAt: "2026-06-18T00:00:02.000Z",
      nextCursor: 3,
      events: [
        { sequence: 1, kind: "started", at: "2026-06-18T00:00:01.000Z", taskId: "sync-task", conversationId: "shared", instanceId: "model-a", tool: "python_execute" },
        { sequence: 2, kind: "content", at: "2026-06-18T00:00:01.500Z", taskId: "sync-task", conversationId: "shared", instanceId: "model-a", tool: "python_execute", stream: "stdout", data: "restored\n" },
        { sequence: 3, kind: "completed", at: "2026-06-18T00:00:02.000Z", taskId: "sync-task", conversationId: "shared", instanceId: "model-a", tool: "python_execute", result: { answer: 42 } }
      ],
      result: { answer: 42 }
    }
  }));
  bridge.webSocketMessage(socket as any, JSON.stringify({ type: "task.done", taskId: "parallel-a", invocationId: "a", conversationId: "shared", instanceId: "model-a", tool: "shell_execute", sequence: 1, kind: "completed", at: "2026-06-18T00:00:03.000Z", result: { model: "a" } }));
  bridge.webSocketMessage(socket as any, JSON.stringify({ type: "task.done", taskId: "parallel-b", invocationId: "b", conversationId: "shared", instanceId: "model-b", tool: "shell_execute", sequence: 1, kind: "completed", at: "2026-06-18T00:00:03.000Z", result: { model: "b" } }));
  await state.flush();

  const restored = await bridge.fetch(new Request("https://bridge/tasks/result?taskId=sync-task"));
  const restoredBody = await restored.json() as any;
  assert.equal(restoredBody.ready, true);
  assert.deepEqual(restoredBody.result, { answer: 42 });

  const list = await bridge.fetch(new Request("https://bridge/tasks/list?conversationId=shared"));
  const listBody = await list.json() as any;
  assert.equal(listBody.count, 3);
  assert.deepEqual(new Set(listBody.tasks.map((task: any) => task.taskId)), new Set(["sync-task", "parallel-a", "parallel-b"]));
});

test("global tool catalog changes notify every active MCP conversation", async () => {
  const state = new State();
  const bridge = new BrowserBridge(state);
  const socket = new FakeSocket();
  const abortA = new AbortController();
  const abortB = new AbortController();
  const responseA = await bridge.fetch(new Request("https://bridge/events?conversationId=conversation-a", { signal: abortA.signal }));
  const responseB = await bridge.fetch(new Request("https://bridge/events?conversationId=conversation-b", { signal: abortB.signal }));
  const readerA = responseA.body!.getReader();
  const readerB = responseB.body!.getReader();
  await Promise.all([readerA.read(), readerB.read()]);

  bridge.webSocketMessage(socket as any, JSON.stringify({
    type: "tools.changed",
    conversationId: "*",
    revision: "global-revision-1",
    change: { action: "created", scope: "global", tool: { name: "shared_tool" } }
  }));
  await state.flush();
  const [noticeA, noticeB] = await Promise.all([readerA.read(), readerB.read()]);
  const decode = (value: Uint8Array | undefined) => new TextDecoder().decode(value);
  assert.match(decode(noticeA.value), /notifications\/tools\/list_changed/);
  assert.match(decode(noticeB.value), /notifications\/tools\/list_changed/);

  abortA.abort();
  abortB.abort();
  await Promise.all([readerA.cancel(), readerB.cancel()]);
});
