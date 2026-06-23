import { randomUUID } from "node:crypto";
import { safeWireResult, serializeError } from "./tool-executor.mjs";

const FINAL_STATES = new Set(["completed", "failed", "cancelled"]);

function now() { return new Date().toISOString(); }

function cleanContext(context = {}) {
  return {
    conversationId: String(context.conversationId || "default-conversation"),
    instanceId: String(context.instanceId || "default-instance")
  };
}

export class AsyncTaskManager {
  constructor({ executor, onEvent = () => {}, onActivity = () => {}, onTaskChanged = () => {}, auditStore = null, maxEventsPerTask = 5000 }) {
    this.executor = executor;
    this.onEvent = onEvent;
    this.onActivity = onActivity;
    this.onTaskChanged = onTaskChanged;
    this.auditStore = auditStore;
    this.maxEventsPerTask = Math.max(100, Number(maxEventsPerTask || 5000));
    this.tasks = new Map();
  }

  start({ taskId = randomUUID(), invocationId = randomUUID(), name, arguments: args = {}, context = {} }) {
    const scope = cleanContext(context);
    const id = String(taskId || randomUUID());
    if (this.tasks.has(id)) throw new Error(`Task already exists: ${id}`);
    const controller = new AbortController();
    const record = {
      taskId: id,
      invocationId: String(invocationId || id),
      name: String(name),
      arguments: args && typeof args === "object" && !Array.isArray(args) ? args : {},
      conversationId: scope.conversationId,
      instanceId: scope.instanceId,
      status: "queued",
      createdAt: now(),
      startedAt: null,
      finishedAt: null,
      updatedAt: now(),
      sequence: 0,
      events: [],
      result: undefined,
      error: null,
      controller,
      promise: null
    };
    this.tasks.set(id, record);
    this.emit(record, "accepted", { status: "queued", arguments: safeWireResult(record.arguments) });
    record.promise = Promise.resolve().then(() => this.run(record));
    return this.summary(record);
  }

  async run(record) {
    if (record.status === "cancelled") return;
    record.status = "running";
    record.startedAt = now();
    record.updatedAt = record.startedAt;
    this.emit(record, "started", { status: "running" });
    this.onActivity({ kind: "task", title: `${record.name} started`, detail: this.summary(record), at: now() });
    try {
      const result = await this.executor.execute(record.name, record.arguments, {
        conversationId: record.conversationId,
        instanceId: record.instanceId,
        taskId: record.taskId,
        invocationId: record.invocationId,
        signal: record.controller.signal,
        onStream: (stream, data, meta = {}) => this.stream(record, stream, data, meta)
      });
      if (record.status === "cancelled") return;
      record.status = "completed";
      record.result = safeWireResult(result);
      record.finishedAt = now();
      record.updatedAt = record.finishedAt;
      this.emit(record, "completed", { status: "completed", result: record.result });
      this.onActivity({ kind: "result", title: `${record.name} completed`, detail: this.summary(record), state: "success", at: now() });
    } catch (error) {
      if (record.status === "cancelled" || record.controller.signal.aborted) {
        if (record.status !== "cancelled") this.markCancelled(record, error?.message || "Cancelled");
        return;
      }
      record.status = "failed";
      record.error = serializeError(error);
      record.finishedAt = now();
      record.updatedAt = record.finishedAt;
      this.emit(record, "failed", { status: "failed", error: record.error });
      this.onActivity({ kind: "error", title: `${record.name} failed`, detail: record.error, state: "error", at: now() });
    }
  }

  stream(record, stream, data, meta = {}) {
    if (FINAL_STATES.has(record.status)) return;
    const text = typeof data === "string" ? data : JSON.stringify(data);
    this.emit(record, "content", { stream: String(stream || "content"), data: text, ...meta });
  }

  emit(record, kind, payload = {}) {
    const event = {
      sequence: ++record.sequence,
      kind,
      at: now(),
      taskId: record.taskId,
      invocationId: record.invocationId,
      conversationId: record.conversationId,
      instanceId: record.instanceId,
      tool: record.name,
      ...payload
    };
    record.updatedAt = event.at;
    record.events.push(event);
    if (record.events.length > this.maxEventsPerTask) record.events.splice(0, record.events.length - this.maxEventsPerTask);
    this.onEvent(event);
    this.onTaskChanged(this.getSnapshot(record));
    this.auditStore?.record({ kind: "task-event", ...safeWireResult(event) });
    return event;
  }

  markCancelled(record, reason = "Cancelled") {
    if (FINAL_STATES.has(record.status)) return this.summary(record);
    record.status = "cancelled";
    record.error = { name: "AbortError", message: String(reason || "Cancelled") };
    record.finishedAt = now();
    record.updatedAt = record.finishedAt;
    this.emit(record, "cancelled", { status: "cancelled", error: record.error });
    return this.summary(record);
  }

  cancel(taskId, reason = "Cancelled by MCP client") {
    const record = this.require(taskId);
    if (FINAL_STATES.has(record.status)) return { ...this.summary(record), cancellationRequested: false };
    record.controller.abort(new Error(reason));
    return { ...this.markCancelled(record, reason), cancellationRequested: true };
  }

  require(taskId) {
    const record = this.tasks.get(String(taskId));
    if (!record) throw new Error(`Unknown task: ${taskId}`);
    return record;
  }

  summary(record) {
    return {
      accepted: true,
      taskId: record.taskId,
      invocationId: record.invocationId,
      conversationId: record.conversationId,
      instanceId: record.instanceId,
      tool: record.name,
      status: record.status,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      updatedAt: record.updatedAt,
      nextCursor: record.sequence,
      streamTool: "task_read",
      statusTool: "task_status",
      resultTool: "task_result",
      cancelTool: "task_cancel"
    };
  }

  getSnapshot(record) {
    return {
      ...this.summary(record),
      arguments: safeWireResult(record.arguments),
      eventCount: record.events.length,
      ...(record.status === "completed" ? { result: record.result } : {}),
      ...(record.error ? { error: record.error } : {})
    };
  }

  get(taskId) {
    const record = this.require(taskId);
    return this.getSnapshot(record);
  }

  read(taskId, cursor = 0, maxEvents = 200) {
    const record = this.require(taskId);
    const after = Math.max(0, Number(cursor || 0));
    const limit = Math.min(2000, Math.max(1, Number(maxEvents || 200)));
    const events = record.events.filter((event) => event.sequence > after).slice(0, limit);
    return { ...this.summary(record), cursor: after, events, nextCursor: events.at(-1)?.sequence ?? after };
  }

  snapshots() {
    return [...this.tasks.values()].map((record) => ({ ...this.getSnapshot(record), events: record.events.map((event) => safeWireResult(event)) }));
  }

  list({ conversationId, instanceId, status, limit = 100 } = {}) {
    let records = [...this.tasks.values()];
    if (conversationId) records = records.filter((record) => record.conversationId === String(conversationId));
    if (instanceId) records = records.filter((record) => record.instanceId === String(instanceId));
    if (status) records = records.filter((record) => record.status === String(status));
    records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { tasks: records.slice(0, Math.min(1000, Math.max(1, Number(limit || 100)))).map((record) => this.summary(record)) };
  }

  async shutdown() {
    for (const record of this.tasks.values()) {
      if (!FINAL_STATES.has(record.status)) {
        record.controller.abort(new Error("Desktop host shutting down"));
        this.markCancelled(record, "Desktop host shutting down");
      }
    }
    await Promise.allSettled([...this.tasks.values()].map((record) => record.promise).filter(Boolean));
  }
}
