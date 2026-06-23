import type {
  BridgeInvocation,
  BridgeInvocationResult,
  DurableObjectStateLike
} from "./types.ts";

type BridgeSocket = WebSocket & {
  accept?: () => void;
  serializeAttachment?: (value: unknown) => void;
  deserializeAttachment?: () => unknown;
};

type SocketMeta = {
  clientId: string;
  browserName: string;
  connectedAt: string;
  lastSeenAt: string;
  extensionVersion?: string;
  activeTab?: { id?: number; title?: string; url?: string } | null;
  toolCount?: number;
  activeTaskCount?: number;
  capabilities?: Record<string, unknown>;
};

type PendingInvocation = {
  socket: BridgeSocket;
  resolve: (value: BridgeInvocationResult) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PendingRequest = {
  socket: BridgeSocket;
  resolve: (value: any) => void;
  timer: ReturnType<typeof setTimeout>;
};

type TaskEvent = {
  sequence: number;
  kind: string;
  at: string;
  taskId: string;
  invocationId?: string;
  conversationId: string;
  instanceId: string;
  tool: string;
  status?: string;
  stream?: string;
  data?: string;
  result?: unknown;
  error?: { name?: string; message: string; stack?: string };
  [key: string]: unknown;
};

type TaskRecord = {
  taskId: string;
  invocationId?: string;
  conversationId: string;
  instanceId: string;
  tool: string;
  status: string;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  updatedAt: string;
  nextCursor: number;
  events: TaskEvent[];
  result?: unknown;
  error?: { name?: string; message: string; stack?: string } | null;
  clientId?: string;
  browserName?: string;
};

const encoder = new TextEncoder();
const FINAL_STATES = new Set(["completed", "failed", "cancelled"]);
const TASK_EVENT_LIMIT = 5000;
const TASK_INDEX_LIMIT = 500;

function json(value: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(value), { ...init, headers });
}

function socketMeta(socket: BridgeSocket): SocketMeta | null {
  try {
    return (socket.deserializeAttachment?.() as SocketMeta | undefined) || null;
  } catch {
    return null;
  }
}

function saveSocketMeta(socket: BridgeSocket, patch: Partial<SocketMeta>): SocketMeta {
  const current = socketMeta(socket) || {
    clientId: "unknown",
    browserName: "Desktop MCP Host",
    connectedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  };
  const next = { ...current, ...patch, lastSeenAt: new Date().toISOString() };
  socket.serializeAttachment?.(next);
  return next;
}

function normalizeTaskEvent(message: any): TaskEvent | null {
  if (!message || typeof message.taskId !== "string") return null;
  return {
    ...message,
    sequence: Math.max(0, Number(message.sequence || 0)),
    kind: String(message.kind || "content"),
    at: String(message.at || new Date().toISOString()),
    taskId: message.taskId,
    conversationId: String(message.conversationId || "default-conversation"),
    instanceId: String(message.instanceId || "default-instance"),
    tool: String(message.tool || "unknown")
  } as TaskEvent;
}

function taskKey(taskId: string): string { return `task:${taskId}`; }
function taskIndexKey(conversationId: string): string { return `task-index:${conversationId}`; }
function catalogRevisionKey(conversationId: string): string { return `catalog-revision:${conversationId}`; }



export class BrowserBridge {
  private readonly state: DurableObjectStateLike;
  private readonly localSockets = new Set<BridgeSocket>();
  private readonly pending = new Map<string, PendingInvocation>();
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly taskQueues = new Map<string, Promise<void>>();
  private readonly indexQueues = new Map<string, Promise<void>>();
  private readonly subscribers = new Map<string, Set<WritableStreamDefaultWriter<Uint8Array>>>();
  private socketCursor = 0;

  constructor(state: DurableObjectStateLike) {
    this.state = state;
  }

  private runBackground(promise: Promise<unknown>): void {
    if (this.state.waitUntil) this.state.waitUntil(promise);
    else void promise;
  }

  private sockets(): BridgeSocket[] {
    const managed = this.state.getWebSockets?.() as BridgeSocket[] | undefined;
    return managed?.length ? managed : [...this.localSockets];
  }

  private connectedSockets(): BridgeSocket[] {
    return this.sockets().filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  private selectSocket(instanceId = "default-instance"): BridgeSocket | null {
    const sockets = this.connectedSockets();
    if (!sockets.length) return null;
    let hash = 0;
    for (const character of instanceId) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
    const index = Math.abs(hash + this.socketCursor++) % sockets.length;
    return sockets[index] || sockets[0];
  }

  private async handleSocket(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "Expected WebSocket upgrade" }, { status: 426 });
    }
    const clientId = request.headers.get("x-bridge-client-id") || crypto.randomUUID();
    const browserName = request.headers.get("x-bridge-browser-name") || "Desktop MCP Host";
    const Pair = (globalThis as unknown as { WebSocketPair: new () => Record<number, BridgeSocket> }).WebSocketPair;
    if (!Pair) return json({ error: "WebSocketPair is unavailable" }, { status: 500 });
    const pair = new Pair();
    const sockets = Object.values(pair);
    const client = sockets[0];
    const server = sockets[1];
    if (!client || !server) return json({ error: "Unable to create WebSocket pair" }, { status: 500 });

    const meta: SocketMeta = {
      clientId,
      browserName,
      connectedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString()
    };
    server.serializeAttachment?.(meta);
    if (this.state.acceptWebSocket) this.state.acceptWebSocket(server, ["desktop", clientId]);
    else {
      server.accept?.();
      this.localSockets.add(server);
      server.addEventListener("message", (event) => this.onMessage(server, event.data));
      server.addEventListener("close", () => this.onClose(server));
      server.addEventListener("error", () => this.onClose(server));
    }
    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
  }

  private async handleInvoke(request: Request): Promise<Response> {
    let invocation: BridgeInvocation;
    try {
      invocation = (await request.json()) as BridgeInvocation;
    } catch {
      return json({ error: "Body must be valid JSON" }, { status: 400 });
    }
    if (!invocation?.id || !invocation?.name || !invocation.arguments || typeof invocation.arguments !== "object") {
      return json({ error: "Invalid bridge invocation" }, { status: 400 });
    }
    const instanceId = String(invocation.instanceId || "default-instance");
    const socket = this.selectSocket(instanceId);
    if (!socket) return json({ error: "No desktop application is connected" }, { status: 503 });
    const timeoutMs = Math.min(30_000, Math.max(1000, Number(invocation.timeoutMs || 15_000)));
    const taskId = String(invocation.taskId || crypto.randomUUID());

    const outcome = await new Promise<BridgeInvocationResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(invocation.id);
        resolve({ ok: false, error: { message: `Desktop did not accept the asynchronous tool call within ${timeoutMs} ms` } });
      }, timeoutMs);
      this.pending.set(invocation.id, { socket, resolve, timer });
      try {
        socket.send(JSON.stringify({
          type: "tool.call",
          id: invocation.id,
          taskId,
          name: invocation.name,
          arguments: invocation.arguments,
          conversationId: invocation.conversationId || "default-conversation",
          instanceId
        }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(invocation.id);
        resolve({ ok: false, error: { message: error instanceof Error ? error.message : String(error) } });
      }
    });

    if (outcome.ok && outcome.result && typeof outcome.result === "object") {
      const accepted = outcome.result as Record<string, unknown>;
      if (accepted.accepted && typeof accepted.taskId === "string") {
        const meta = socketMeta(socket);
        await this.upsertAcceptedTask({
          taskId: accepted.taskId,
          invocationId: String(accepted.invocationId || invocation.id),
          conversationId: String(accepted.conversationId || invocation.conversationId || "default-conversation"),
          instanceId: String(accepted.instanceId || instanceId),
          tool: String(accepted.tool || invocation.name),
          status: String(accepted.status || "queued"),
          createdAt: String(accepted.createdAt || new Date().toISOString()),
          startedAt: accepted.startedAt ? String(accepted.startedAt) : null,
          finishedAt: accepted.finishedAt ? String(accepted.finishedAt) : null,
          updatedAt: String(accepted.updatedAt || new Date().toISOString()),
          nextCursor: Number(accepted.nextCursor || 0),
          events: [],
          clientId: meta?.clientId,
          browserName: meta?.browserName
        });
      }
    }

    return json(outcome, { status: outcome.ok ? 202 : 502 });
  }

  private async handleCatalog(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId") || "default-conversation";
    const socket = this.selectSocket(`catalog:${conversationId}`);
    if (!socket) return json({ error: "No desktop application is connected" }, { status: 503 });
    const requestId = crypto.randomUUID();
    const outcome = await new Promise<any>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        resolve({ ok: false, error: { message: "Timed out reading the desktop tool catalog" } });
      }, 15_000);
      this.pendingRequests.set(requestId, { socket, resolve, timer });
      socket.send(JSON.stringify({ type: "catalog.get", requestId, conversationId }));
    });
    if (!outcome.ok) return json(outcome, { status: 502 });
    return json(outcome.result || { conversationId, revision: null, count: 0, tools: [] });
  }

  private async loadTask(taskId: string): Promise<TaskRecord | null> {
    const cached = this.tasks.get(taskId);
    if (cached) return cached;
    const stored = await this.state.storage.get<TaskRecord>(taskKey(taskId));
    if (stored) this.tasks.set(taskId, stored);
    return stored || null;
  }

  private async saveTask(record: TaskRecord): Promise<void> {
    this.tasks.set(record.taskId, record);
    await this.state.storage.put(taskKey(record.taskId), record);
    const key = taskIndexKey(record.conversationId);
    const priorQueue = this.indexQueues.get(key) || Promise.resolve();
    const nextQueue = priorQueue.catch(() => {}).then(async () => {
      const prior = (await this.state.storage.get<string[]>(key)) || [];
      const next = [record.taskId, ...prior.filter((id) => id !== record.taskId)].slice(0, TASK_INDEX_LIMIT);
      await this.state.storage.put(key, next);
    });
    this.indexQueues.set(key, nextQueue);
    try { await nextQueue; }
    finally { if (this.indexQueues.get(key) === nextQueue) this.indexQueues.delete(key); }
  }

  private queueTaskUpdate(taskId: string, operation: () => Promise<void>): Promise<void> {
    const prior = this.taskQueues.get(taskId) || Promise.resolve();
    const next = prior.catch(() => {}).then(operation);
    this.taskQueues.set(taskId, next);
    return next.finally(() => {
      if (this.taskQueues.get(taskId) === next) this.taskQueues.delete(taskId);
    });
  }

  private upsertAcceptedTask(partial: TaskRecord): Promise<void> {
    return this.queueTaskUpdate(partial.taskId, async () => {
      const existing = await this.loadTask(partial.taskId);
      if (existing) {
        existing.invocationId ||= partial.invocationId;
        existing.clientId ||= partial.clientId;
        existing.browserName ||= partial.browserName;
        existing.conversationId ||= partial.conversationId;
        existing.instanceId ||= partial.instanceId;
        existing.tool ||= partial.tool;
        existing.createdAt ||= partial.createdAt;
        await this.saveTask(existing);
        return;
      }
      await this.saveTask(partial);
    });
  }

  private applyTaskSnapshot(socket: BridgeSocket, snapshot: any): Promise<void> {
    const taskId = String(snapshot?.taskId || "");
    if (!taskId) return Promise.resolve();
    return this.queueTaskUpdate(taskId, async () => {
      const existing = await this.loadTask(taskId);
      const meta = socketMeta(socket);
      const incomingEvents = Array.isArray(snapshot.events)
        ? snapshot.events.map(normalizeTaskEvent).filter((event: TaskEvent | null): event is TaskEvent => Boolean(event))
        : [];
      const mergedEvents = [...(existing?.events || [])];
      for (const event of incomingEvents) {
        if (!mergedEvents.some((candidate) => candidate.sequence === event.sequence)) mergedEvents.push(event);
      }
      mergedEvents.sort((a, b) => a.sequence - b.sequence);
      if (mergedEvents.length > TASK_EVENT_LIMIT) mergedEvents.splice(0, mergedEvents.length - TASK_EVENT_LIMIT);
      const record: TaskRecord = {
        taskId,
        invocationId: String(snapshot.invocationId || existing?.invocationId || taskId),
        conversationId: String(snapshot.conversationId || existing?.conversationId || "default-conversation"),
        instanceId: String(snapshot.instanceId || existing?.instanceId || "default-instance"),
        tool: String(snapshot.tool || existing?.tool || "unknown"),
        status: String(snapshot.status || existing?.status || "queued"),
        createdAt: String(snapshot.createdAt || existing?.createdAt || new Date().toISOString()),
        startedAt: snapshot.startedAt ?? existing?.startedAt ?? null,
        finishedAt: snapshot.finishedAt ?? existing?.finishedAt ?? null,
        updatedAt: String(snapshot.updatedAt || existing?.updatedAt || new Date().toISOString()),
        nextCursor: Math.max(Number(snapshot.nextCursor || 0), Number(existing?.nextCursor || 0), ...mergedEvents.map((event) => Number(event.sequence || 0))),
        events: mergedEvents,
        ...(snapshot.result !== undefined ? { result: snapshot.result } : existing?.result !== undefined ? { result: existing.result } : {}),
        ...(snapshot.error ? { error: snapshot.error } : existing?.error ? { error: existing.error } : {}),
        clientId: meta?.clientId || existing?.clientId,
        browserName: meta?.browserName || existing?.browserName
      };
      await this.saveTask(record);
      this.broadcast(record.conversationId, "notifications/progress", {
        progressToken: record.taskId,
        progress: record.nextCursor,
        total: FINAL_STATES.has(record.status) ? record.nextCursor : undefined,
        message: `Task ${record.tool} resynchronized (${record.status})`
      });
    });
  }

  private applyTaskEvent(socket: BridgeSocket, event: TaskEvent): Promise<void> {
    return this.queueTaskUpdate(event.taskId, () => this.applyTaskEventLocked(socket, event));
  }

  private async applyTaskEventLocked(socket: BridgeSocket, event: TaskEvent): Promise<void> {
    const existing = await this.loadTask(event.taskId);
    const meta = socketMeta(socket);
    const record: TaskRecord = existing || {
      taskId: event.taskId,
      invocationId: event.invocationId,
      conversationId: event.conversationId,
      instanceId: event.instanceId,
      tool: event.tool,
      status: "queued",
      createdAt: event.at,
      updatedAt: event.at,
      nextCursor: 0,
      events: [],
      clientId: meta?.clientId,
      browserName: meta?.browserName
    };
    if (!record.events.some((candidate) => candidate.sequence === event.sequence)) record.events.push(event);
    record.events.sort((a, b) => a.sequence - b.sequence);
    if (record.events.length > TASK_EVENT_LIMIT) record.events.splice(0, record.events.length - TASK_EVENT_LIMIT);
    record.nextCursor = Math.max(record.nextCursor || 0, event.sequence || 0);
    record.updatedAt = event.at;
    if (event.kind === "started") {
      record.status = "running";
      record.startedAt = event.at;
    } else if (event.kind === "completed") {
      record.status = "completed";
      record.result = event.result;
      record.finishedAt = event.at;
    } else if (event.kind === "failed") {
      record.status = "failed";
      record.error = event.error || { message: "Desktop tool failed" };
      record.finishedAt = event.at;
    } else if (event.kind === "cancelled") {
      record.status = "cancelled";
      record.error = event.error || { message: "Task cancelled" };
      record.finishedAt = event.at;
    } else if (event.status) {
      record.status = String(event.status);
    }
    await this.saveTask(record);
    this.broadcast(record.conversationId, "notifications/progress", {
      progressToken: record.taskId,
      progress: event.sequence,
      total: FINAL_STATES.has(record.status) ? event.sequence : undefined,
      message: event.kind === "content" ? String(event.data || "") : `${record.tool}: ${event.kind}`,
      task: { taskId: record.taskId, instanceId: record.instanceId, status: record.status, event }
    });
    this.broadcast(record.conversationId, "notifications/tasks/updated", {
      taskId: record.taskId,
      instanceId: record.instanceId,
      status: record.status,
      event
    });
  }

  private async taskFromRequest(request: Request): Promise<{ task: TaskRecord | null; url: URL }> {
    const url = new URL(request.url);
    const taskId = url.searchParams.get("taskId") || "";
    return { task: taskId ? await this.loadTask(taskId) : null, url };
  }

  private async handleTaskStatus(request: Request): Promise<Response> {
    const { task } = await this.taskFromRequest(request);
    if (!task) return json({ error: "Unknown task" }, { status: 404 });
    const { events, result, ...summary } = task;
    return json({ ...summary, eventCount: events.length, resultAvailable: task.status === "completed", error: task.error || null });
  }

  private async handleTaskRead(request: Request): Promise<Response> {
    const { task, url } = await this.taskFromRequest(request);
    if (!task) return json({ error: "Unknown task" }, { status: 404 });
    const cursor = Math.max(0, Number(url.searchParams.get("cursor") || 0));
    const maxEvents = Math.min(2000, Math.max(1, Number(url.searchParams.get("maxEvents") || 200)));
    const events = task.events.filter((event) => event.sequence > cursor).slice(0, maxEvents);
    return json({
      taskId: task.taskId,
      conversationId: task.conversationId,
      instanceId: task.instanceId,
      tool: task.tool,
      status: task.status,
      cursor,
      events,
      nextCursor: events.at(-1)?.sequence ?? cursor,
      finished: FINAL_STATES.has(task.status)
    });
  }

  private async handleTaskResult(request: Request): Promise<Response> {
    const { task } = await this.taskFromRequest(request);
    if (!task) return json({ error: "Unknown task" }, { status: 404 });
    return json({
      taskId: task.taskId,
      conversationId: task.conversationId,
      instanceId: task.instanceId,
      tool: task.tool,
      status: task.status,
      ready: FINAL_STATES.has(task.status),
      ...(task.status === "completed" ? { result: task.result } : {}),
      ...(task.error ? { error: task.error } : {})
    });
  }

  private async handleTaskList(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId") || "default-conversation";
    const instanceId = url.searchParams.get("instanceId") || "";
    const status = url.searchParams.get("status") || "";
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));
    const ids = (await this.state.storage.get<string[]>(taskIndexKey(conversationId))) || [];
    const loaded = await Promise.all(ids.slice(0, TASK_INDEX_LIMIT).map((id) => this.loadTask(id)));
    const tasks = loaded.filter((task): task is TaskRecord => Boolean(task))
      .filter((task) => !instanceId || task.instanceId === instanceId)
      .filter((task) => !status || task.status === status)
      .slice(0, limit)
      .map(({ events, result, ...task }) => ({ ...task, eventCount: events.length, resultAvailable: task.status === "completed" }));
    return json({ conversationId, instanceId: instanceId || null, count: tasks.length, tasks });
  }

  private async handleTaskCancel(request: Request): Promise<Response> {
    let body: { taskId?: unknown; reason?: unknown } = {};
    try { body = (await request.json()) as typeof body; } catch { return json({ error: "Body must be valid JSON" }, { status: 400 }); }
    const taskId = String(body.taskId || "");
    const task = await this.loadTask(taskId);
    if (!task) return json({ error: "Unknown task" }, { status: 404 });
    if (FINAL_STATES.has(task.status)) return json({ cancellationRequested: false, taskId, status: task.status });
    const socket = this.connectedSockets().find((candidate) => socketMeta(candidate)?.clientId === task.clientId) || this.selectSocket(task.instanceId);
    if (!socket) return json({ error: "Desktop application is not connected" }, { status: 503 });
    const requestId = crypto.randomUUID();
    socket.send(JSON.stringify({ type: "task.cancel", requestId, taskId, reason: String(body.reason || "Cancelled by MCP client") }));
    return json({ cancellationRequested: true, taskId, status: task.status }, { status: 202 });
  }

  private handleEvents(request: Request): Response {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId") || "default-conversation";
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    let set = this.subscribers.get(conversationId);
    if (!set) {
      set = new Set();
      this.subscribers.set(conversationId, set);
    }
    set.add(writer);
    void writer.write(encoder.encode(`event: endpoint\ndata: ${JSON.stringify({ conversationId, connected: true })}\n\n`));
    const cleanup = () => {
      const subscribers = this.subscribers.get(conversationId);
      subscribers?.delete(writer);
      if (subscribers?.size === 0) this.subscribers.delete(conversationId);
      void writer.close().catch(() => {});
    };
    request.signal.addEventListener("abort", cleanup, { once: true });
    return new Response(stream.readable, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store",
        connection: "keep-alive"
      }
    });
  }

  private broadcast(conversationId: string, method: string, params: Record<string, unknown>): void {
    const payload = encoder.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method, params })}\n\n`);
    for (const writer of this.subscribers.get(conversationId) || []) {
      void writer.write(payload).catch(() => {
        this.subscribers.get(conversationId)?.delete(writer);
      });
    }
  }

  private broadcastAll(method: string, params: Record<string, unknown>): void {
    for (const conversationId of this.subscribers.keys()) this.broadcast(conversationId, method, params);
  }



  private handleStatus(): Response {
    const clients = this.connectedSockets().map((socket) => socketMeta(socket)).filter(Boolean);
    const activeTasks = [...this.tasks.values()].filter((task) => !FINAL_STATES.has(task.status)).length;
    return json({ connected: clients.length > 0, clients, pendingCalls: this.pending.size, activeTasks, retainedTasks: this.tasks.size });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/socket") return this.handleSocket(request);
    if (url.pathname === "/invoke" && request.method === "POST") return this.handleInvoke(request);
    if (url.pathname === "/catalog" && request.method === "GET") return this.handleCatalog(request);
    if (url.pathname === "/tasks/status" && request.method === "GET") return this.handleTaskStatus(request);
    if (url.pathname === "/tasks/read" && request.method === "GET") return this.handleTaskRead(request);
    if (url.pathname === "/tasks/result" && request.method === "GET") return this.handleTaskResult(request);
    if (url.pathname === "/tasks/list" && request.method === "GET") return this.handleTaskList(request);
    if (url.pathname === "/tasks/cancel" && request.method === "POST") return this.handleTaskCancel(request);
    if (url.pathname === "/events" && request.method === "GET") return this.handleEvents(request);
    if (url.pathname === "/status" && request.method === "GET") return this.handleStatus();
    if (url.pathname === "/catalog/revision" && request.method === "GET") {
      const conversationId = url.searchParams.get("conversationId") || "default-conversation";
      const revision = await this.state.storage.get<string>(catalogRevisionKey(conversationId));
      return json({ conversationId, revision: revision || null });
    }
    return json({ error: "Not found" }, { status: 404 });
  }

  private onMessage(socket: BridgeSocket, raw: string | ArrayBuffer): void {
    this.runBackground(this.handleMessage(socket, raw));
  }

  private async handleMessage(socket: BridgeSocket, raw: string | ArrayBuffer): Promise<void> {
    let message: any;
    try {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message?.type === "hello" || message?.type === "heartbeat") {
      saveSocketMeta(socket, {
        clientId: String(message.clientId || socketMeta(socket)?.clientId || "unknown"),
        browserName: String(message.browserName || socketMeta(socket)?.browserName || "Desktop MCP Host"),
        extensionVersion: typeof message.extensionVersion === "string" ? message.extensionVersion : socketMeta(socket)?.extensionVersion,
        activeTab: message.activeTab || socketMeta(socket)?.activeTab || null,
        toolCount: Number.isFinite(message.toolCount) ? Number(message.toolCount) : socketMeta(socket)?.toolCount,
        activeTaskCount: Number.isFinite(message.activeTaskCount) ? Number(message.activeTaskCount) : socketMeta(socket)?.activeTaskCount,
        capabilities: message.capabilities && typeof message.capabilities === "object" ? message.capabilities : socketMeta(socket)?.capabilities
      });
      if (message.type === "hello") socket.send(JSON.stringify({ type: "hello.ack", connected: true, at: new Date().toISOString() }));
      return;
    }
    if (message?.type === "tool.result" && typeof message.id === "string") {
      const pending = this.pending.get(message.id);
      if (!pending || pending.socket !== socket) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      const meta = saveSocketMeta(socket, {});
      pending.resolve({
        ok: Boolean(message.ok),
        ...(message.ok ? { result: message.result } : { error: message.error || { message: "Desktop tool failed" } }),
        clientId: meta.clientId,
        browserName: meta.browserName
      });
      return;
    }
    if (message?.type === "catalog.result" && typeof message.requestId === "string") {
      const pending = this.pendingRequests.get(message.requestId);
      if (!pending || pending.socket !== socket) return;
      clearTimeout(pending.timer);
      this.pendingRequests.delete(message.requestId);
      pending.resolve(message);
      return;
    }
    if (message?.type === "task.sync") {
      await this.applyTaskSnapshot(socket, message.task);
      return;
    }
    if (message?.type === "task.event" || message?.type === "task.done") {
      const event = normalizeTaskEvent(message);
      if (event) await this.applyTaskEvent(socket, event);
      return;
    }
    if (message?.type === "tools.changed") {
      const conversationId = String(message.conversationId || "default-conversation");
      const revision = String(message.revision || new Date().toISOString());
      await this.state.storage.put(catalogRevisionKey(conversationId), revision);
      const notification = {
        level: "info",
        logger: "desktop-context-mcp",
        data: { message: "Tool catalog changed", revision, change: message.change || null }
      };
      if (conversationId === "*") {
        this.broadcastAll("notifications/tools/list_changed", {});
        this.broadcastAll("notifications/message", notification);
      } else {
        this.broadcast(conversationId, "notifications/tools/list_changed", {});
        this.broadcast(conversationId, "notifications/message", notification);
      }
      return;
    }
  }

  private onClose(socket: BridgeSocket): void {
    this.localSockets.delete(socket);
    for (const [id, pending] of this.pending) {
      if (pending.socket !== socket) continue;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.resolve({ ok: false, error: { message: "Desktop application disconnected before accepting the tool call" } });
    }
    for (const [id, pending] of this.pendingRequests) {
      if (pending.socket !== socket) continue;
      clearTimeout(pending.timer);
      this.pendingRequests.delete(id);
      pending.resolve({ ok: false, error: { message: "Desktop application disconnected" } });
    }
  }

  webSocketMessage(socket: BridgeSocket, message: string | ArrayBuffer): void {
    this.onMessage(socket, message);
  }

  webSocketClose(socket: BridgeSocket): void {
    this.onClose(socket);
  }

  webSocketError(socket: BridgeSocket): void {
    this.onClose(socket);
  }
}
