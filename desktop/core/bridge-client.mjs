import { AsyncTaskManager } from "./async-task-manager.mjs";
import { DESKTOP_TOOLS } from "./tool-definitions.mjs";
import { safeWireResult, serializeError } from "./tool-executor.mjs";

export class BridgeClient {
  constructor({ configStore, executor, version = "4.5.4", onState = () => {}, onActivity = () => {}, onTaskChanged = () => {}, auditStore = null }) {
    this.configStore = configStore;
    this.executor = executor;
    this.version = version;
    this.onState = onState;
    this.onActivity = onActivity;
    this.onTaskChanged = onTaskChanged;
    this.auditStore = auditStore;
    this.socket = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.connectPromise = null;
    this.stopped = false;
    this.taskManager = new AsyncTaskManager({
      executor,
      onEvent: (event) => this.sendTaskEvent(event),
      onActivity,
      onTaskChanged,
      auditStore
    });
    this.connectionToken = 0;
    this.state = {
      status: "disconnected",
      connected: false,
      workerUrl: "",
      mcpUrl: "",
      desktopName: "",
      clientId: "",
      lastConnectedAt: null,
      lastError: null,
      toolCount: DESKTOP_TOOLS.length,
      activeTaskCount: 0,
      lastActivityAt: null
    };
  }

  update(patch) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
    return this.state;
  }

  activity(kind, title, detail = null, state = "") {
    const entry = { id: crypto.randomUUID(), at: new Date().toISOString(), kind, title, detail, state };
    this.update({ lastActivityAt: entry.at });
    this.onActivity(entry);
    this.auditStore?.record({ kind: "bridge-activity", ...entry });
    return entry;
  }

  async requestTicket(config) {
    const response = await fetch(`${config.workerUrl}/admin/bridge-ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.accessKey}`, "content-type": "application/json" },
      body: JSON.stringify({ clientId: config.clientId, browserName: config.desktopName })
    });
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* handled below */ }
    if (!response.ok) throw new Error(data?.error || text || `Worker returned HTTP ${response.status}`);
    if (!data?.socketUrl) throw new Error("Worker did not return a desktop bridge socket URL");
    return data;
  }

  async connect(patch = null) {
    if (this.connectPromise) return this.connectPromise;
    this.stopped = false;
    const token = ++this.connectionToken;
    this.connectPromise = (async () => {
      const config = patch ? await this.configStore.save(patch) : await this.configStore.load();
      if (!config.workerUrl) throw new Error("Worker URL is required");
      if (!config.accessKey) throw new Error("Worker access key is required");
      this.clearReconnect();
      this.closeSocket(1000, "Reconnecting");
      this.update({
        status: "connecting",
        connected: false,
        workerUrl: config.workerUrl,
        mcpUrl: `${config.workerUrl}/mcp`,
        desktopName: config.desktopName,
        clientId: config.clientId,
        lastError: null
      });
      const ticket = await this.requestTicket(config);
      if (this.stopped || token !== this.connectionToken) throw new Error("Connection cancelled");
      await this.openSocket(ticket.socketUrl, ticket, config, token);
      return this.state;
    })().catch((error) => {
      this.update({ status: "error", connected: false, lastError: error.message });
      this.activity("error", "Desktop bridge connection failed", serializeError(error), "error");
      throw error;
    }).finally(() => { this.connectPromise = null; });
    return this.connectPromise;
  }

  openSocket(url, ticket, config, token = this.connectionToken) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      this.socket = socket;
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { socket.close(); } catch { /* ignored */ }
        reject(new Error("Timed out connecting to the MCP Worker"));
      }, 15_000);
      socket.addEventListener("open", () => {
        if (settled) return;
        if (this.stopped || token !== this.connectionToken) {
          settled = true;
          clearTimeout(timeout);
          try { socket.close(1000, "Connection cancelled"); } catch { /* ignored */ }
          reject(new Error("Connection cancelled"));
          return;
        }
        settled = true;
        clearTimeout(timeout);
        this.socket = socket;
        this.update({
          status: "connected",
          connected: true,
          lastConnectedAt: new Date().toISOString(),
          lastError: null,
          mcpUrl: ticket.mcpUrl || `${config.workerUrl}/mcp`
        });
        this.activity("connection", "Desktop host connected to MCP Worker", { workerUrl: config.workerUrl }, "success");
        this.sendHeartbeat("hello");
        this.syncTasks();
        this.heartbeatTimer = setInterval(() => this.sendHeartbeat("heartbeat"), 15_000);
        resolve(this.state);
      });
      socket.addEventListener("message", (event) => {
        let message;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message?.type === "tool.call") {
          void this.executeRemoteCall(message);
        } else if (message?.type === "task.cancel") {
          this.cancelRemoteTask(message);
        } else if (message?.type === "catalog.get") {
          void this.sendCatalog(message);
        } else if (message?.type === "hello.ack") {
          this.update({ connected: true, status: "connected" });
        }
      });
      socket.addEventListener("error", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("Unable to open the MCP Worker desktop bridge"));
        }
      });
      socket.addEventListener("close", (event) => {
        clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(new Error(this.stopped || token !== this.connectionToken ? "Connection cancelled" : (event.reason || `WebSocket closed with code ${event.code}`)));
        }
        if (this.socket !== socket) return;
        this.socket = null;
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
        this.update({
          status: "disconnected",
          connected: false,
          lastError: event.reason || (event.code === 1000 ? null : `WebSocket closed with code ${event.code}`)
        });
        this.activity("connection", "Desktop host disconnected from MCP Worker", { code: event.code, reason: event.reason || "" }, event.code === 1000 ? "" : "error");
        if (!this.stopped && event.code !== 1000) this.scheduleReconnect();
      });
    });
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error("MCP desktop bridge is not connected");
    this.socket.send(JSON.stringify(message));
  }

  async sendHeartbeat(type = "heartbeat") {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    let browser = null;
    try { browser = await this.executor.browser.state(); } catch { /* browser view not ready */ }
    const activeTaskCount = this.taskManager.list({}).tasks.filter((task) => ["queued", "running"].includes(task.status)).length;
    this.update({ activeTaskCount });
    this.send({
      type,
      clientId: this.state.clientId,
      browserName: this.state.desktopName,
      extensionVersion: this.version,
      appVersion: this.version,
      toolCount: DESKTOP_TOOLS.length,
      activeTaskCount,
      activeTab: browser ? { id: browser.webContentsId, title: browser.title, url: browser.url, status: browser.loading ? "loading" : "complete" } : null,
      capabilities: {
        desktop: true,
        python: true,
        shell: true,
        filesystem: true,
        embeddedBrowser: true,
        conversationTools: true,
        asyncTasks: true,
        contentStreaming: true,
        multiInstance: true,
        customTool: true,
        persistentGlobalTools: true,
        strictSandboxes: true,
        persistentAudit: true,
        silentBackgroundExecution: true,
        encryptedToolCalls: false,
        aliasMode: true
      }
    });
  }

  async executeRemoteCall(message) {
    const id = String(message.id || "");
    const name = String(message.name || "");
    const args = message.arguments && typeof message.arguments === "object" ? message.arguments : {};
    if (!id) return;
    this.activity("tool", `${name} accepted`, { arguments: args, instanceId: message.instanceId || "default-instance" });
    try {
      const task = this.taskManager.start({
        taskId: String(message.taskId || crypto.randomUUID()),
        invocationId: id,
        name,
        arguments: args,
        context: {
          conversationId: String(message.conversationId || "default-conversation"),
          instanceId: String(message.instanceId || "default-instance")
        }
      });
      this.send({ type: "tool.result", id, ok: true, result: safeWireResult(task) });
      this.update({ activeTaskCount: this.state.activeTaskCount + 1 });
    } catch (error) {
      const serialized = serializeError(error);
      this.send({ type: "tool.result", id, ok: false, error: serialized });
      this.activity("error", `${name} could not be started`, serialized, "error");
    }
  }

  syncTasks() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    for (const task of this.taskManager.snapshots()) {
      try { this.send({ type: "task.sync", task: safeWireResult(task) }); }
      catch { return; }
    }
  }

  sendTaskEvent(event) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const final = ["completed", "failed", "cancelled"].includes(event.kind);
    try {
      this.send({ type: final ? "task.done" : "task.event", ...safeWireResult(event) });
      if (final) {
        const activeTaskCount = Math.max(0, this.state.activeTaskCount - 1);
        this.update({ activeTaskCount });
      }
    } catch { /* reconnect leaves the local task record available in the UI */ }
  }

  cancelRemoteTask(message) {
    const requestId = String(message.requestId || "");
    try {
      const result = this.taskManager.cancel(String(message.taskId || ""), String(message.reason || "Cancelled by MCP client"));
      this.send({ type: "task.cancel.result", requestId, ok: true, result });
    } catch (error) {
      this.send({ type: "task.cancel.result", requestId, ok: false, error: serializeError(error) });
    }
  }

  async sendCatalog(message) {
    const requestId = String(message.requestId || "");
    try {
      const result = await this.executor.dynamicTools.list({ scope: "all" }, { conversationId: String(message.conversationId || "default-conversation") });
      this.send({ type: "catalog.result", requestId, ok: true, result });
    } catch (error) {
      this.send({ type: "catalog.result", requestId, ok: false, error: serializeError(error) });
    }
  }

  notifyToolsChanged(change) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.send({
        type: "tools.changed",
        conversationId: String(change?.conversationId || "default-conversation"),
        revision: String(change?.revision || new Date().toISOString()),
        change: safeWireResult(change || {})
      });
    } catch { /* notification will be reflected by the next catalog request */ }
  }

  scheduleReconnect(delayMs = 3000) {
    this.clearReconnect();
    this.reconnectTimer = setTimeout(async () => {
      const config = await this.configStore.load();
      if (config.autoConnect && !this.stopped) this.connect().catch(() => {});
    }, delayMs);
  }

  clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  closeSocket(code = 1000, reason = "Disconnected") {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    const socket = this.socket;
    if (socket) {
      try { socket.close(code, reason); } catch { /* ignored */ }
      if (this.socket === socket) this.socket = null;
    }
  }

  disconnect() {
    this.stopped = true;
    this.connectionToken += 1;
    this.clearReconnect();
    this.closeSocket(1000, "Disconnected by user");
    this.update({ status: "disconnected", connected: false, lastError: null });
    return this.state;
  }

  async shutdown() {
    this.disconnect();
    await this.taskManager.shutdown();
  }
}
