import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { AuditStore } from "./core/audit-store.mjs";
import { BridgeClient } from "./core/bridge-client.mjs";
import { ConfigStore } from "./core/config-store.mjs";
import { DynamicToolRegistry } from "./core/dynamic-tool-registry.mjs";
import { FileSystemTools } from "./core/fs-tools.mjs";
import { ProcessManager } from "./core/process-manager.mjs";
import { PythonManager } from "./core/python-manager.mjs";
import { SandboxManager } from "./core/sandbox-manager.mjs";
import { SystemTools } from "./core/system-tools.mjs";
import { ToolExecutor } from "./core/tool-executor.mjs";
import { DESKTOP_TOOLS } from "./core/tool-definitions.mjs";
import { allAliasNames } from "./core/tool-aliases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const RENDERER = path.join(HERE, "renderer");
const packageJson = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
const VERSION = packageJson.version || "0.0.0";
const activities = [];
const clients = new Set();
let audit = null;
let configStore = null;
let bridge = null;
let executor = null;
let sandbox = null;
let dynamicTools = null;
let server = null;
let controlPanelShell = null;
let controlPanelProfile = null;


async function exists(filePath) {
  try { await stat(filePath); return true; }
  catch { return false; }
}

function appDataDir() {
  const base = process.platform === "win32"
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"))
    : path.join(os.homedir(), ".local", "share");
  return path.join(base, "Desktop Context MCP");
}

function sendEvent(type, payload) {
  const data = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const response of clients) response.write(data);
}

function addActivity(entry) {
  const normalized = { id: entry.id || randomUUID(), at: entry.at || new Date().toISOString(), ...entry };
  activities.push(normalized);
  if (activities.length > 1000) activities.splice(0, activities.length - 1000);
  audit?.record({ kind: "ui-activity", ...normalized });
  sendEvent("activity", normalized);
}

async function wireRuntime() {
  const userData = appDataDir();
  await mkdir(userData, { recursive: true });
  audit = new AuditStore({ rootDir: path.join(userData, "audit") });
  await audit.initialize();
  configStore = new ConfigStore(path.join(userData, "desktop-mcp-config.json"));
  const initialConfig = await configStore.load();
  sandbox = new SandboxManager({ rootDir: path.join(userData, "sandboxes"), config: initialConfig, onActivity: addActivity });
  await sandbox.initialize();
  const processes = new ProcessManager();
  const python = new PythonManager();
  dynamicTools = new DynamicToolRegistry({
    rootDir: path.join(userData, "model-tool-cache"),
    pythonManager: python,
    sandboxManager: sandbox,
    staticToolNames: new Set([...DESKTOP_TOOLS.map((tool) => tool.function.name), ...allAliasNames()]),
    onChanged: (entry) => {
      addActivity({ kind: "tool-cache", title: `${entry.scope || "conversation"} tool ${entry.action}`, detail: entry, state: "success", at: new Date().toISOString() });
      audit?.record({ kind: "tool-catalog-change", ...entry, at: new Date().toISOString() });
      bridge?.notifyToolsChanged(entry);
      sendEvent("tools-changed", entry);
    }
  });
  const dummy = {
    state: async () => ({ ready: false, note: "Visible control panel is opened in a clean temporary Edge app profile. Model browser tools use hidden per-instance Edge/Chrome CDP profiles." }),
    navigate: async (args) => sandbox.browserNavigate(args, { conversationId: "control-panel", instanceId: "control-panel" }),
    back: async () => sandbox.browserBack({ conversationId: "control-panel", instanceId: "control-panel" }),
    forward: async () => sandbox.browserForward({ conversationId: "control-panel", instanceId: "control-panel" }),
    reload: async (args = {}) => sandbox.browserReload(args, { conversationId: "control-panel", instanceId: "control-panel" }),
    executeJavaScript: async (args) => sandbox.browserExecute(args, { conversationId: "control-panel", instanceId: "control-panel" }),
    screenshot: async (args) => sandbox.browserScreenshot(args, { conversationId: "control-panel", instanceId: "control-panel" }),
    sendCdp: async (args) => sandbox.cdp({ conversationId: "control-panel", instanceId: "control-panel" }, String(args.method || ""), args.params || {}),
    setZoom: async (args) => sandbox.browserZoom(args, { conversationId: "control-panel", instanceId: "control-panel" })
  };
  executor = new ToolExecutor({
    fileSystem: new FileSystemTools(),
    processes,
    python,
    desktop: {},
    system: new SystemTools({}, python),
    browser: dummy,
    dynamicTools,
    sandbox,
    onActivity: addActivity
  });
  bridge = new BridgeClient({
    configStore,
    executor,
    version: VERSION,
    onState: (state) => sendEvent("bridge-state", state),
    onActivity: addActivity,
    onTaskChanged: (task) => sendEvent("task-changed", task),
    auditStore: audit
  });
}

async function jsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function json(response, status, value) {
  const body = Buffer.from(JSON.stringify(value, null, 2));
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": body.length, "cache-control": "no-store" });
  response.end(body);
}

async function invoke(method, args = []) {
  switch (method) {
    case "getBootstrap": {
      const config = await configStore.load();
      const [auditLog, auditStats, toolCatalog, sandboxes] = await Promise.all([
        audit.query({ limit: 250 }), audit.stats(), dynamicTools.listAllStored({ include_source: false }), sandbox.listSandboxes().catch((error) => ({ engine: "windows-process", count: 0, sandboxes: [], error: error.message }))
      ]);
      return { config: configStore.publicValue(config), bridgeState: bridge.state, activities, tasks: bridge.taskManager.snapshots(), audit: auditLog, auditStats, toolCatalog, sandboxes, toolCount: DESKTOP_TOOLS.length, version: VERSION, platform: process.platform };
    }
    case "saveConfig": { const saved = await configStore.save(args[0] || {}); sandbox.updateConfig(saved); return configStore.publicValue(saved); }
    case "connect": return bridge.connect(args[0] || null);
    case "disconnect": return bridge.disconnect();
    case "getTools": return DESKTOP_TOOLS;
    case "getCreatedTools": return dynamicTools.listAllStored({ include_source: Boolean(args[0]?.include_source), search: args[0]?.search || "" });
    case "getToolSource": return dynamicTools.get(args[0] || {}, { conversationId: args[0]?.conversation_id || "control-panel" });
    case "getTasks": return bridge.taskManager.list(args[0] || {});
    case "getTask": return bridge.taskManager.get(args[0]);
    case "cancelTask": return bridge.taskManager.cancel(args[0], "Cancelled from desktop control panel");
    case "getAudit": return audit.query(args[0] || {});
    case "getAuditStats": return audit.stats();
    case "clearAudit": return audit.clear();
    case "getSandboxes": return sandbox.listSandboxes();
    case "removeSandbox": return sandbox.removeSandbox(args[0] || {}, { conversationId: args[0]?.conversation_id || "control-panel", instanceId: args[0]?.instance_id || "control-panel" });
    case "testTool": return executor.execute(String(args[0]), args[1] || {}, { conversationId: args[2]?.conversationId || "control-panel", instanceId: args[2]?.instanceId || "control-panel" });
    case "getBrowserState": return sandbox.browserState({ conversationId: "control-panel", instanceId: "control-panel" });
    case "navigate": return sandbox.browserNavigate({ url: args[0], wait_until: "load", timeout_ms: 120000 }, { conversationId: "control-panel", instanceId: "control-panel" });
    case "back": return sandbox.browserBack({ conversationId: "control-panel", instanceId: "control-panel" });
    case "forward": return sandbox.browserForward({ conversationId: "control-panel", instanceId: "control-panel" });
    case "reload": return sandbox.browserReload({}, { conversationId: "control-panel", instanceId: "control-panel" });
    case "clearActivity": activities.splice(0, activities.length); return { cleared: true };
    default: throw new Error(`Unknown control-panel API method: ${method}`);
  }
}

const mime = new Map([[".html", "text/html; charset=utf-8"], [".js", "application/javascript; charset=utf-8"], [".css", "text/css; charset=utf-8"], [".svg", "image/svg+xml"], [".png", "image/png"]]);
async function staticFile(request, response, pathname) {
  let target = path.resolve(RENDERER, pathname === "/" ? "index.html" : pathname.slice(1));
  if (!target.startsWith(RENDERER + path.sep) && target !== path.join(RENDERER, "index.html")) return json(response, 403, { error: "Forbidden" });
  try {
    const details = await stat(target);
    if (!details.isFile()) throw new Error("not file");
    response.writeHead(200, { "content-type": mime.get(path.extname(target).toLowerCase()) || "application/octet-stream", "content-length": details.size, "cache-control": "no-store" });
    createReadStream(target).pipe(response);
  } catch {
    json(response, 404, { error: "Not found" });
  }
}

async function handle(request, response) {
  const url = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);
  try {
    if (url.pathname === "/api/events") {
      response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
      response.write(`event: hello\ndata: ${JSON.stringify({ ok: true, version: VERSION })}\n\n`);
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (url.pathname === "/api/invoke" && request.method === "POST") {
      const body = await jsonBody(request);
      const result = await invoke(String(body.method || ""), Array.isArray(body.args) ? body.args : []);
      return json(response, 200, { ok: true, result });
    }
    if (url.pathname === "/health") return json(response, 200, { ok: true, version: VERSION, runtime: "windows-node-edge-app" });
    return staticFile(request, response, url.pathname);
  } catch (error) {
    return json(response, 500, { ok: false, error: { name: error.name, message: error.message, stack: error.stack } });
  }
}

async function startServer() {
  await wireRuntime();
  server = createServer((req, res) => handle(req, res));
  const port = Number(process.env.DESKTOP_MCP_PORT || 0);
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/`;
  console.log(`Desktop Context MCP v${VERSION}`);
  console.log(`Control panel: ${url}`);
  console.log("Runtime: Windows Node host + clean Edge app-mode control panel; Docker, Podman, Electron, and WebView2 builds are not used.");
  if ((await configStore.load()).autoConnect !== false) bridge.connect().catch((error) => addActivity({ kind: "bridge", title: "Auto-connect failed", error: error.message, state: "error", at: new Date().toISOString() }));
  launchShell(url);
}

function commandExists(command) {
  return new Promise((resolve) => {
    const checker = process.platform === "win32" ? spawn("where", [command], { windowsHide: true, stdio: "ignore" }) : spawn("which", [command], { stdio: "ignore" });
    checker.once("exit", (code) => resolve(code === 0));
    checker.once("error", () => resolve(false));
  });
}
async function launchShell(url) {
  if (process.env.DESKTOP_MCP_NO_UI === "1") return;
  if (process.platform !== "win32") return;
  const edge = await findEdgeExecutable();
  const profileRoot = path.join(appDataDir(), "control-panel-edge-profile");
  controlPanelProfile = profileRoot;
  await rm(profileRoot, { recursive: true, force: true }).catch(() => null);
  await mkdir(profileRoot, { recursive: true });
  const args = [
    `--user-data-dir=${profileRoot}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=RestoreOnStartup,Translate,EdgeSignIn,msEdgeSync",
    "--disable-sync",
    "--disable-extensions",
    "--new-window",
    `--app=${url}`
  ];
  const child = spawn(edge, args, { windowsHide: false, stdio: "ignore", detached: false });
  controlPanelShell = child;
  child.once("exit", () => {
    if (controlPanelShell === child) controlPanelShell = null;
  });
  child.once("error", (error) => addActivity({ kind: "ui", title: "Unable to open clean Edge control panel", error: error.message, state: "error", at: new Date().toISOString() }));
  addActivity({ kind: "ui", title: "Opened clean Edge control panel", detail: { profile: profileRoot, userProfile: false }, state: "success", at: new Date().toISOString() });
}

async function findEdgeExecutable() {
  const candidates = [];
  if (process.env.DESKTOP_MCP_UI_BROWSER) candidates.push(process.env.DESKTOP_MCP_UI_BROWSER);
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const pfx86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  candidates.push(
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pfx86, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
    "msedge.exe"
  );
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !(await exists(candidate))) continue;
    if (!path.isAbsolute(candidate) && !(await commandExists(candidate))) continue;
    return candidate;
  }
  throw new Error("Microsoft Edge was not found. Install Edge or set DESKTOP_MCP_UI_BROWSER to msedge.exe.");
}

process.on("SIGINT", async () => { await shutdown(); process.exit(0); });
process.on("SIGTERM", async () => { await shutdown(); process.exit(0); });
async function shutdown() {
  await Promise.resolve(bridge?.disconnect()).catch(() => null);
  await Promise.resolve(sandbox?.stopAll()).catch(() => null);
  if (controlPanelShell && controlPanelShell.exitCode === null) {
    try { controlPanelShell.kill("SIGTERM"); } catch { /* ignore */ }
  }
  await new Promise((resolve) => server?.close(resolve) || resolve());
  if (controlPanelProfile) await rm(controlPanelProfile, { recursive: true, force: true }).catch(() => null);
}

await startServer();
