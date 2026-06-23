const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const api = window.desktopMcp;
const state = { config: null, bridge: null, activities: [], tasks: [], audit: [], auditStats: {}, tools: [], sandboxes: [], selectedDetail: "" };

function formatTime(value) {
  if (!value) return "Never";
  try { return new Date(value).toLocaleString(); } catch { return String(value); }
}
function short(value, length = 120) {
  let text;
  try { text = typeof value === "string" ? value : JSON.stringify(value); } catch { text = String(value); }
  return text.length > length ? `${text.slice(0, length)}…` : text;
}
function esc(value) {
  const node = document.createElement("span"); node.textContent = String(value ?? ""); return node.innerHTML;
}
function showDetail(title, value) {
  state.selectedDetail = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  $("#detail-title").textContent = title;
  $("#detail-content").textContent = state.selectedDetail;
  $("#detail-dialog").showModal();
}
function setError(message = "") { $("#connection-error").textContent = String(message || ""); }
function setBrowserStatus(message, kind = "") {
  const status = $("#browser-status");
  status.textContent = message;
  status.dataset.state = kind;
}
async function runButton(button, label, fn) {
  const prior = button?.textContent;
  if (button) { button.disabled = true; if (label) button.textContent = label; }
  try { return await fn(); }
  catch (error) { setError(error.stack || error.message || String(error)); throw error; }
  finally { if (button) { button.disabled = false; button.textContent = prior; } }
}

function renderBridge(value = {}) {
  state.bridge = value;
  const connected = Boolean(value.connected), pill = $("#connection-pill");
  pill.classList.toggle("connected", connected); pill.classList.toggle("error", value.status === "error");
  $("#connection-label").textContent = connected ? "Connected" : value.status === "connecting" ? "Connecting…" : value.status === "error" ? "Error" : "Disconnected";
  $("#mcp-url").textContent = value.mcpUrl || (state.config?.workerUrl ? `${state.config.workerUrl}/mcp` : "Not configured");
  $("#last-connected").textContent = formatTime(value.lastConnectedAt); $("#connection-error").textContent = value.lastError || "";
  $("#connect-button").disabled = value.status === "connecting";
  $("#disconnect-button").disabled = false;
  $("#active-task-count").textContent = `${value.activeTaskCount || state.tasks.filter((task) => ["queued", "running"].includes(task.status)).length} active`;
}

function loadConfig(config = {}) {
  state.config = config;
  $("#worker-url").value = config.workerUrl || ""; $("#access-key").value = config.accessKey || ""; $("#desktop-name").value = config.desktopName || "Desktop MCP Host";
  $("#auto-connect").checked = config.autoConnect !== false; $("#start-url").value = config.startUrl || "https://www.google.com/"; $("#python-path").value = config.python || "";
  $("#container-engine").value = "windows-process"; $("#sandbox-image").value = "hidden Edge/Chrome profile";
  $("#sandbox-screen").value = config.sandboxScreen || "1920x1080x24"; $("#sandbox-memory").value = config.sandboxMemory || ""; $("#sandbox-cpus").value = config.sandboxCpus || "";
  $("#sandbox-network").value = "host"; $("#keep-sandboxes-running").checked = config.keepSandboxesRunning === true;
  if (config.startUrl) { $("#address").value = config.startUrl; }
}
function configFromForm() {
  return {
    workerUrl: $("#worker-url").value.trim(), accessKey: $("#access-key").value.trim(), desktopName: $("#desktop-name").value.trim(), autoConnect: $("#auto-connect").checked,
    startUrl: $("#start-url").value.trim(), python: $("#python-path").value.trim(), sandboxMode: "windows-workspace", containerEngine: "windows-process",
    sandboxImage: "windows-workspace", sandboxScreen: $("#sandbox-screen").value.trim(), sandboxMemory: $("#sandbox-memory").value.trim(),
    sandboxCpus: $("#sandbox-cpus").value.trim(), sandboxNetwork: "host", keepSandboxesRunning: $("#keep-sandboxes-running").checked
  };
}

function renderMetrics() {
  const events = state.auditStats.totalSequence || state.audit.length;
  const running = state.tasks.filter((task) => ["queued", "running"].includes(task.status)).length;
  $("#metric-total").textContent = events.toLocaleString(); $("#metric-running").textContent = running;
  $("#metric-completed").textContent = state.tasks.filter((task) => task.status === "completed").length;
  $("#metric-failed").textContent = state.tasks.filter((task) => task.status === "failed").length;
  $("#active-task-count").textContent = `${running} active`;
}

function filteredTasks() {
  const search = $("#call-search").value.trim().toLowerCase(), status = $("#call-status").value, instance = $("#call-instance").value.trim().toLowerCase();
  return [...state.tasks].sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt))).filter((task) => {
    if (status && task.status !== status) return false;
    if (instance && !String(task.instanceId || "").toLowerCase().includes(instance)) return false;
    if (search && !JSON.stringify(task).toLowerCase().includes(search)) return false;
    return true;
  });
}
function renderTasks() {
  const body = $("#task-table"); body.replaceChildren();
  for (const task of filteredTasks()) {
    const row = document.createElement("tr");
    row.innerHTML = `<td>${esc(formatTime(task.createdAt))}</td><td><div>${esc(task.instanceId)}</div><div class="mono">${esc(task.conversationId)}</div></td><td><strong>${esc(task.tool)}</strong></td><td><span class="state ${esc(task.status)}">${esc(task.status)}</span></td><td class="mono">${esc(task.taskId)}</td><td><button class="small detail-task">Details</button>${["queued","running"].includes(task.status) ? ' <button class="small cancel-task danger">Cancel</button>' : ""}</td>`;
    row.querySelector(".detail-task").addEventListener("click", async () => { try { showDetail(`${task.tool} · ${task.taskId}`, await api.getTask(task.taskId)); } catch { showDetail(`${task.tool} · ${task.taskId}`, task); } });
    row.querySelector(".cancel-task")?.addEventListener("click", async (event) => runButton(event.currentTarget, "Cancelling…", async () => { await api.cancelTask(task.taskId); await refreshCalls(); }));
    body.append(row);
  }
  if (!body.children.length) { const row = document.createElement("tr"); row.innerHTML = '<td colspan="6"><div class="empty">No matching tool calls.</div></td>'; body.append(row); }
  renderMetrics();
}

function renderAudit() {
  const list = $("#audit-list"); list.replaceChildren();
  const search = $("#call-search").value.trim().toLowerCase(), status = $("#call-status").value, instance = $("#call-instance").value.trim().toLowerCase();
  const records = state.audit.filter((record) => (!search || JSON.stringify(record).toLowerCase().includes(search)) && (!status || record.status === status) && (!instance || String(record.instanceId || "").toLowerCase().includes(instance))).slice(0, 250);
  for (const record of records) {
    const node = document.createElement("button"); node.className = "audit-item";
    node.innerHTML = `<time>${esc(formatTime(record.at))}</time><strong>${esc(record.tool || record.kind || "event")}</strong><span>${esc(short(record.data || record.error || record.result || record.arguments || record, 220))}</span>`;
    node.addEventListener("click", () => showDetail(`${record.tool || record.kind || "Audit event"} · ${record.sequence || ""}`, record)); list.append(node);
  }
  if (!records.length) list.innerHTML = '<div class="empty">No audit records yet.</div>';
}

function renderActivities() {
  const list = $("#activity-list"); list.replaceChildren();
  for (const item of state.activities.slice(-300).reverse()) {
    const node = document.createElement("button"); node.className = `activity-item ${item.state || ""}`;
    node.innerHTML = `<small>${esc(formatTime(item.at))}</small><span><strong>${esc(item.title || item.name || item.kind || "Activity")}</strong><br>${esc(short(item.detail || item.error || item.arguments || "", 260))}</span>`;
    node.addEventListener("click", () => showDetail(item.title || item.kind || "Activity", item)); list.append(node);
  }
  if (!state.activities.length) list.innerHTML = '<div class="empty">No session activity.</div>';
}

function renderTools() {
  const grid = $("#tool-grid"); grid.replaceChildren();
  const search = $("#tool-search").value.trim().toLowerCase(), scope = $("#tool-scope").value;
  const tools = state.tools.filter((tool) => (!search || JSON.stringify(tool).toLowerCase().includes(search)) && (scope === "all" || tool.scope === scope));
  for (const tool of tools) {
    const node = document.createElement("article"); node.className = "tool-card";
    node.innerHTML = `<div class="section-heading"><h3>${esc(tool.name)}</h3><span class="badge ${esc(tool.scope)}">${esc(tool.scope)}</span></div><p>${esc(tool.description)}</p>${tool.ownerConversationId ? `<div class="mono">conversation: ${esc(tool.ownerConversationId)}</div>` : ""}<div class="mono">${esc(tool.sourceHash || "")}</div><div class="card-actions"><button class="inspect">Inspect source</button><button class="schema">Schema</button></div>`;
    node.querySelector(".inspect").addEventListener("click", async (event) => runButton(event.currentTarget, "Loading…", async () => { const result = await api.getToolSource({ name: tool.name, scope: tool.scope, conversation_id: tool.ownerConversationId || undefined }); showDetail(`${tool.name} source`, result); }));
    node.querySelector(".schema").addEventListener("click", () => showDetail(`${tool.name} schema`, tool.inputSchema)); grid.append(node);
  }
  if (!tools.length) grid.innerHTML = '<div class="empty">No model-created tools in this scope.</div>';
  const global = state.tools.filter((tool) => tool.scope === "global").length;
  $("#global-tool-count").textContent = `${global} global tools`;
}

function sandboxName(box) { return box.name || box.Name || (Array.isArray(box.Names) ? box.Names[0] : box.Names) || (box.key ? `winws-${box.key}` : "sandbox"); }
function sandboxKey(box) {
  if (box.key) return box.key;
  const name = sandboxName(box);
  return String(name).startsWith("winws-") ? String(name).slice(6) : String(box.ID || box.Id || "");
}
function renderSandboxes() {
  const grid = $("#sandbox-grid"); grid.replaceChildren(); const items = state.sandboxes?.sandboxes || [];
  for (const box of items) {
    const name = sandboxName(box), key = sandboxKey(box);
    const status = box.State || box.Status || box.runtime || "workspace";
    const node = document.createElement("article"); node.className = "sandbox-card";
    node.innerHTML = `<div class="section-heading"><h3>${esc(name)}</h3><span class="badge">${esc(status)}</span></div><p>${esc(box.Image || box.image || "Persistent isolated workspace")}</p><div class="mono">${esc(key || "")}</div><div class="card-actions"><button class="details">Details</button><button class="remove danger">Remove workspace</button></div>`;
    node.querySelector(".details").addEventListener("click", () => showDetail(name, box));
    node.querySelector(".remove").addEventListener("click", async (event) => runButton(event.currentTarget, "Removing…", async () => {
      setError("");
      const result = await api.removeSandbox({ key, name, conversation_id: box.conversationId, instance_id: box.instanceId, delete_workspace: true });
      state.activities.push({ kind: "sandbox", title: "Workspace removed", detail: result, state: "success", at: new Date().toISOString() });
      await refreshSandboxes(); renderActivities(); showDetail("Workspace removed", result);
    }));
    grid.append(node);
  }
  if (!items.length) grid.innerHTML = `<div class="empty">${esc(state.sandboxes?.error || "No sandboxes have been created yet.")}</div>`;
  $("#sandbox-count").textContent = `${items.length} sandboxes`;
}

function upsertTask(task) {
  const index = state.tasks.findIndex((item) => item.taskId === task.taskId);
  if (index >= 0) state.tasks[index] = { ...state.tasks[index], ...task }; else state.tasks.push(task);
  renderTasks();
}
async function refreshCalls() {
  const [tasks, audit, stats] = await Promise.all([api.getTasks({ limit: 1000 }), api.getAudit({ limit: 1000 }), api.getAuditStats()]);
  state.tasks = tasks.tasks || []; state.audit = audit.records || []; state.auditStats = stats || {}; renderTasks(); renderAudit();
}
async function refreshTools() { const result = await api.getCreatedTools({ scope: "all", include_source: false }); state.tools = result.tools || []; renderTools(); }
async function refreshSandboxes() { state.sandboxes = await api.getSandboxes().catch((error) => ({ count:0,sandboxes:[],error:error.message })); renderSandboxes(); }

function normalizeAddress(value) { const text = String(value || "").trim(); if (!text) return "about:blank"; try { return new URL(text).toString(); } catch { return `https://${text}`; } }
async function setupBrowser() {
  setBrowserStatus("Hidden browser ready on demand", "ready");
}

async function connect(event = null) {
  setError("");
  await runButton(event?.currentTarget || $("#connect-button"), "Connecting…", async () => {
    const config = await api.saveConfig(configFromForm()); loadConfig(config); renderBridge(await api.connect(config));
  });
}
async function disconnect(event = null) {
  await runButton(event?.currentTarget || $("#disconnect-button"), "Disconnecting…", async () => {
    const result = await api.disconnect(); renderBridge(result); setError("");
  });
}

function showPanel(name) {
  $$(".nav-button").forEach((button) => button.classList.toggle("active", button.dataset.panel === name));
  $$(".panel").forEach((panel) => panel.classList.toggle("active", panel.dataset.panel === name));
}

async function bootstrap() {
  const boot = await api.getBootstrap(); loadConfig(boot.config); state.activities = boot.activities || []; state.tasks = boot.tasks || [];
  state.audit = boot.audit?.records || []; state.auditStats = boot.auditStats || {}; state.tools = boot.toolCatalog?.tools || []; state.sandboxes = boot.sandboxes || { sandboxes: [] };
  $("#tool-count").textContent = `${boot.toolCount} built-ins`; $("#subtitle").textContent = `v${boot.version} · ${boot.platform} · Windows-only, silent, persistent, multi-model execution`;
  renderBridge(boot.bridgeState); renderTasks(); renderAudit(); renderTools(); renderSandboxes(); renderActivities(); await setupBrowser();
  api.onBridgeState(renderBridge); api.onActivity((entry) => { state.activities.push(entry); if (state.activities.length > 1000) state.activities.shift(); renderActivities(); });
  api.onTaskChanged(upsertTask); api.onToolsChanged(async () => refreshTools()); api.onOpenInBrowser(({ url }) => { $("#address").value = url; setBrowserStatus("Open-in-browser request routed to hidden browser", "busy"); });
}

$$(".nav-button").forEach((button) => button.addEventListener("click", () => showPanel(button.dataset.panel)));
$("#connect-button").addEventListener("click", connect); $("#disconnect-button").addEventListener("click", disconnect);
$("#settings-toggle").addEventListener("click", () => $("#settings-dialog").showModal());
$("#save-settings").addEventListener("click", async (event) => { event.preventDefault(); await runButton(event.currentTarget, "Saving…", async () => { const config = await api.saveConfig(configFromForm()); loadConfig(config); $("#settings-dialog").close(); }); });
$("#refresh-calls").addEventListener("click", (event) => runButton(event.currentTarget, "Refreshing…", refreshCalls));
$("#clear-audit").addEventListener("click", async (event) => runButton(event.currentTarget, "Clearing…", async () => { await api.clearAudit(); state.audit = []; state.auditStats = {}; renderAudit(); renderMetrics(); }));
$("#call-search").addEventListener("input", () => { renderTasks(); renderAudit(); }); $("#call-status").addEventListener("change", () => { renderTasks(); renderAudit(); }); $("#call-instance").addEventListener("input", () => { renderTasks(); renderAudit(); });
$("#refresh-tools").addEventListener("click", (event) => runButton(event.currentTarget, "Refreshing…", refreshTools)); $("#tool-search").addEventListener("input", renderTools); $("#tool-scope").addEventListener("change", renderTools);
$("#refresh-sandboxes").addEventListener("click", (event) => runButton(event.currentTarget, "Refreshing…", refreshSandboxes)); $("#clear-activity").addEventListener("click", async (event) => runButton(event.currentTarget, "Clearing…", async () => { await api.clearActivity(); state.activities = []; renderActivities(); }));
$("#run-self-test").addEventListener("click", async (event) => runButton(event.currentTarget, "Testing…", async () => { const out = $("#self-test-output"); out.textContent = "Creating or reusing the control-panel Windows workspace…"; try { const result = await api.testTool("python_execute", { code: "import os, platform, sys\nprint('isolated-python-ok')\nprint(sys.executable)\nprint(platform.platform())\nprint(os.getcwd())", timeout_ms: 120000 }, { conversationId: "control-panel", instanceId: "control-panel" }); out.textContent = JSON.stringify(result, null, 2); await refreshSandboxes(); } catch (error) { out.textContent = error.stack || error.message || String(error); throw error; } }));
$("#copy-detail").addEventListener("click", async (event) => runButton(event.currentTarget, "Copied", async () => { await navigator.clipboard.writeText(state.selectedDetail); }));
$("#address-form").addEventListener("submit", async (event) => { event.preventDefault(); const url = normalizeAddress($("#address").value); $("#address").value = url; setBrowserStatus("Navigating hidden browser…", "busy"); try { await api.navigate(url); setBrowserStatus("Hidden browser navigated", "ready"); await refreshSandboxes(); } catch (error) { setBrowserStatus(error.message, "error"); } });
$("#browser-back").addEventListener("click", (event) => runButton(event.currentTarget, "←", async () => { await api.back(); setBrowserStatus("Hidden browser went back", "ready"); }));
$("#browser-forward").addEventListener("click", (event) => runButton(event.currentTarget, "→", async () => { await api.forward(); setBrowserStatus("Hidden browser went forward", "ready"); }));
$("#browser-reload").addEventListener("click", (event) => runButton(event.currentTarget, "↻", async () => { await api.reload(); setBrowserStatus("Hidden browser reloaded", "ready"); }));

bootstrap().catch((error) => { setError(error.stack || error.message || String(error)); });
