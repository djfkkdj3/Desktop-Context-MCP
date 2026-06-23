(() => {
  async function invoke(method, ...args) {
    const response = await fetch("/api/invoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args })
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
      const error = payload?.error || { message: `HTTP ${response.status}` };
      const thrown = new Error(error.message || "Control-panel request failed");
      if (error.stack) thrown.stack = error.stack;
      throw thrown;
    }
    return payload.result;
  }
  const listeners = new Map();
  function on(type, callback) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(callback);
    return () => listeners.get(type)?.delete(callback);
  }
  const events = new EventSource("/api/events");
  for (const type of ["bridge-state", "activity", "task-changed", "tools-changed", "open-in-browser"]) {
    events.addEventListener(type, (event) => {
      let value = null;
      try { value = JSON.parse(event.data); } catch { value = event.data; }
      for (const callback of listeners.get(type) || []) callback(value);
    });
  }
  window.desktopMcp = {
    getBootstrap: () => invoke("getBootstrap"),
    saveConfig: (patch) => invoke("saveConfig", patch),
    connect: (patch) => invoke("connect", patch),
    disconnect: () => invoke("disconnect"),
    getTools: () => invoke("getTools"),
    getCreatedTools: (args) => invoke("getCreatedTools", args),
    getToolSource: (args) => invoke("getToolSource", args),
    getTasks: (filters) => invoke("getTasks", filters),
    getTask: (taskId) => invoke("getTask", taskId),
    cancelTask: (taskId) => invoke("cancelTask", taskId),
    getAudit: (filters) => invoke("getAudit", filters),
    getAuditStats: () => invoke("getAuditStats"),
    clearAudit: () => invoke("clearAudit"),
    getSandboxes: () => invoke("getSandboxes"),
    removeSandbox: (args) => invoke("removeSandbox", args),
    testTool: (name, args, context) => invoke("testTool", name, args, context),
    getBrowserState: () => invoke("getBrowserState"),
    navigate: (url) => invoke("navigate", url),
    back: () => invoke("back"),
    forward: () => invoke("forward"),
    reload: () => invoke("reload"),
    clearActivity: () => invoke("clearActivity"),
    onBridgeState: (callback) => on("bridge-state", callback),
    onActivity: (callback) => on("activity", callback),
    onTaskChanged: (callback) => on("task-changed", callback),
    onToolsChanged: (callback) => on("tools-changed", callback),
    onOpenInBrowser: (callback) => on("open-in-browser", callback)
  };
})();
