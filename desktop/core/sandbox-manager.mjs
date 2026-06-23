import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { runProcess } from "./python-manager.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SANDBOX_HELPERS = path.resolve(HERE, "../sandbox");
const FINAL_PROCESS_STATES = new Set(["exited", "failed", "killed"]);

function now() { return new Date().toISOString(); }
function hash(value, length = 24) { return createHash("sha256").update(String(value)).digest("hex").slice(0, length); }
function cleanId(value, fallback) { return String(value || fallback).trim() || fallback; }
function contextScope(context = {}) {
  const conversationId = cleanId(context.conversationId || context.conversation_id, "default-conversation");
  const instanceId = cleanId(context.instanceId || context.instance_id, "default-instance");
  return { conversationId, instanceId, key: hash(`${conversationId}\0${instanceId}`, 24) };
}
function parseJsonOutput(result, label) {
  let payload = null;
  const lines = String(result.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try { payload = JSON.parse(lines[index]); break; } catch { /* continue */ }
  }
  if (!payload || result.exitCode !== 0 || payload.ok === false) {
    const detail = payload?.error?.traceback || payload?.error?.message || result.stderr || result.stdout || `${label} exited with code ${result.exitCode}`;
    throw new Error(`${label} failed: ${detail}`);
  }
  return payload.result ?? payload;
}
function trimOutput(value, maxChars) {
  const text = String(value || "");
  if (text.length <= maxChars) return { text, truncated: false, dropped: 0 };
  return { text: text.slice(-maxChars), truncated: true, dropped: text.length - maxChars };
}
function maybeQuotePowerShell(value) { return `'${String(value).replace(/'/g, "''")}'`; }

async function exists(filePath) {
  try { await import("node:fs/promises").then(({ access }) => access(filePath)); return true; }
  catch { return false; }
}

export class SandboxManager {
  constructor({ rootDir, config = {}, onActivity = () => {}, runner = runProcess, spawnImpl = spawn }) {
    this.rootDir = path.resolve(rootDir);
    this.workspaceRoot = path.join(this.rootDir, "workspaces");
    this.pipCache = path.join(this.rootDir, "shared-cache", "pip");
    this.onActivity = onActivity;
    this.runner = runner;
    this.spawnImpl = spawnImpl;
    this.ensureQueues = new Map();
    this.processes = new Map();
    this.pythonSessions = new Map();
    this.browsers = new Map();
    this.updateConfig(config);
  }

  updateConfig(config = {}) {
    this.config = {
      sandboxMode: "windows-workspace",
      python: String(config.python || "").trim() || "python",
      browserPath: String(config.browserPath || "").trim(),
      keepRunning: config.keepSandboxesRunning === true,
      screen: String(config.sandboxScreen || "1920x1080x24").trim() || "1920x1080x24",
      memory: String(config.sandboxMemory || ""),
      cpus: String(config.sandboxCpus || ""),
      network: String(config.sandboxNetwork || "host")
    };
  }

  scope(context = {}) {
    const identity = contextScope(context);
    return {
      ...identity,
      name: `winws-${identity.key}`,
      workspace: path.join(this.workspaceRoot, identity.key),
      metadataPath: path.join(this.workspaceRoot, identity.key, ".desktop-mcp", "sandbox.json"),
      browserProfile: path.join(this.workspaceRoot, identity.key, ".desktop-mcp", "browser-profile"),
      clipboardPath: path.join(this.workspaceRoot, identity.key, ".desktop-mcp", "clipboard.txt"),
      port: 42000 + (Number.parseInt(identity.key.slice(0, 4), 16) % 15000)
    };
  }

  async initialize() {
    await Promise.all([mkdir(this.workspaceRoot, { recursive: true }), mkdir(this.pipCache, { recursive: true })]);
  }

  async ensure(context = {}) {
    const scope = this.scope(context);
    const prior = this.ensureQueues.get(scope.key);
    if (prior) return prior;
    const next = (async () => {
      await this.initialize();
      await mkdir(scope.workspace, { recursive: true });
      await mkdir(path.dirname(scope.metadataPath), { recursive: true });
      await mkdir(scope.browserProfile, { recursive: true });
      const created = !(await exists(scope.metadataPath));
      const metadata = { version: 2, runtime: "windows-workspace", ...scope, updatedAt: now(), createdAt: created ? now() : undefined };
      await writeFile(scope.metadataPath, JSON.stringify(metadata, null, 2) + "\n", "utf8");
      this.onActivity({ kind: "sandbox", title: created ? "Windows workspace created" : "Windows workspace ready", detail: { conversationId: scope.conversationId, instanceId: scope.instanceId, name: scope.name, workspace: scope.workspace }, state: "success", at: now() });
      return { ...scope, runtime: "windows-workspace", running: true, created };
    })();
    this.ensureQueues.set(scope.key, next);
    return next.finally(() => { if (this.ensureQueues.get(scope.key) === next) this.ensureQueues.delete(scope.key); });
  }

  publicSandbox(sandbox) {
    return {
      key: sandbox.key,
      name: sandbox.name,
      conversationId: sandbox.conversationId,
      instanceId: sandbox.instanceId,
      workspace: "/workspace",
      hostWorkspace: sandbox.workspace,
      runtime: "windows-workspace",
      engine: "windows-process",
      image: null,
      isolated: true,
      isolation: "workspace-process-profile",
      background: true,
      silent: true,
      browserPort: sandbox.port,
      note: "Docker/Podman-free Windows workspace isolation. Tool filesystem, Python, processes, clipboard, and browser profile are per-instance; this is not a kernel/container boundary."
    };
  }

  normalizeWorkspacePath(value, sandbox = null) {
    const root = path.resolve((sandbox?.workspace) || this.scope({}).workspace);
    const raw = String(value || "/workspace").replace(/\\/g, "/");
    let relative;
    if (raw === "/workspace" || raw === "/workspace/") relative = ".";
    else if (raw.startsWith("/workspace/")) relative = raw.slice("/workspace/".length);
    else if (raw.startsWith("/opt/desktop-mcp/")) {
      const name = raw.slice("/opt/desktop-mcp/".length);
      return path.join(SANDBOX_HELPERS, name);
    } else if (path.isAbsolute(value) && path.resolve(value).startsWith(root)) {
      return path.resolve(value);
    } else {
      relative = raw.replace(/^\.\//, "");
    }
    const target = path.resolve(root, relative || ".");
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`Path escapes Windows workspace: ${value}`);
    return target;
  }

  normalizeContainerPath(value) {
    const text = String(value || "/workspace").replace(/\\/g, "/");
    if (text.startsWith("/workspace")) return text;
    if (path.isAbsolute(value || "")) return "/workspace";
    return `/workspace/${text.replace(/^\.\//, "")}`;
  }

  pythonCommand(preferred) { return String(preferred || this.config.python || "python"); }

  mapCommand(sandbox, command, args = [], options = {}) {
    let executable = String(command || "");
    let argv = [...args].map(String);
    const lowered = executable.replace(/\\/g, "/").toLowerCase();
    if (lowered === "/bin/bash" || lowered.endsWith("/bash")) {
      executable = process.platform === "win32" ? "powershell.exe" : "sh";
      const scriptIndex = argv.findIndex((item) => item === "-lc" || item === "-c");
      const script = scriptIndex >= 0 ? argv[scriptIndex + 1] || "" : argv.join(" ");
      argv = process.platform === "win32"
        ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script]
        : ["-lc", script];
    }
    if (lowered === "python3") executable = this.pythonCommand();
    argv = argv.map((arg) => {
      if (arg.startsWith("/workspace")) return this.normalizeWorkspacePath(arg, sandbox);
      if (arg.startsWith("/opt/desktop-mcp/")) return this.normalizeWorkspacePath(arg, sandbox);
      return arg;
    });
    const cwd = this.normalizeWorkspacePath(options.cwd || "/workspace", sandbox);
    return { executable, argv, cwd };
  }

  async run(context, command, args = [], options = {}) {
    const sandbox = await this.ensure(context);
    const mapped = this.mapCommand(sandbox, command, args, options);
    const env = { DESKTOP_MCP_WORKSPACE: sandbox.workspace, PIP_CACHE_DIR: this.pipCache, ...(options.env || {}) };
    const result = await this.runner(mapped.executable, mapped.argv, {
      cwd: mapped.cwd,
      env,
      stdin: options.stdin,
      timeoutMs: options.timeoutMs ?? 120_000,
      maxOutputChars: options.maxOutputChars ?? 2_000_000,
      signal: options.signal,
      onOutput: options.onOutput,
      onStdout: options.onStdout,
      onStderr: options.onStderr
    });
    return { ...result, sandbox: this.publicSandbox(sandbox) };
  }

  async shell(args, context = {}) {
    const sandbox = await this.ensure(context);
    const command = String(args.command || "");
    const shell = process.platform === "win32" ? "powershell.exe" : "/bin/sh";
    const shellArgs = process.platform === "win32"
      ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]
      : ["-lc", command];
    const result = await this.run(context, shell, shellArgs, {
      cwd: args.cwd || "/workspace", env: args.env, stdin: args.stdin,
      timeoutMs: args.timeout_ms ?? 120_000, maxOutputChars: args.max_output_chars ?? 2_000_000,
      signal: context.signal, onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
    return { command, shell, cwd: this.normalizeContainerPath(args.cwd || "/workspace"), ...result };
  }

  async pythonInfo(args = {}, context = {}) {
    const code = `import json,os,platform,site,sys; print(json.dumps({"executable":sys.executable,"version":sys.version,"versionInfo":list(sys.version_info),"implementation":platform.python_implementation(),"platform":platform.platform(),"prefix":sys.prefix,"basePrefix":sys.base_prefix,"path":sys.path,"sitePackages":site.getsitepackages() if hasattr(site,"getsitepackages") else [],"userSite":site.getusersitepackages(),"cwd":os.getcwd()}))`;
    const result = await this.run(context, this.pythonCommand(args.python), ["-c", code], { timeoutMs: 30_000, maxOutputChars: 500_000 });
    if (result.exitCode !== 0) throw new Error(result.stderr || "Windows workspace Python inspection failed");
    return { ...JSON.parse(result.stdout.trim()), sandbox: result.sandbox };
  }

  async pythonExecute(args, context = {}) {
    return this.run(context, this.pythonCommand(args.python), ["-u", "-c", String(args.code || ""), ...(args.args || []).map(String)], {
      cwd: args.cwd || "/workspace", env: args.env, stdin: args.stdin,
      timeoutMs: args.timeout_ms ?? 120_000, maxOutputChars: args.max_output_chars ?? 2_000_000,
      signal: context.signal, onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
  }

  async pythonPip(args, context = {}) {
    return this.run(context, this.pythonCommand(args.python), ["-u", "-m", "pip", ...(args.args || []).map(String)], {
      cwd: args.cwd || "/workspace", env: args.env, timeoutMs: args.timeout_ms ?? 600_000, maxOutputChars: 5_000_000,
      signal: context.signal, onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
  }

  async pythonCreateVenv(args, context = {}) {
    const sandbox = await this.ensure(context);
    const hostTarget = this.normalizeWorkspacePath(args.path || ".venv", sandbox);
    const flags = [];
    if (args.system_site_packages) flags.push("--system-site-packages");
    if (args.clear) flags.push("--clear");
    if (args.upgrade_deps) flags.push("--upgrade-deps");
    const result = await this.run(context, this.pythonCommand(args.python), ["-u", "-m", "venv", ...flags, hostTarget], {
      timeoutMs: args.timeout_ms ?? 600_000, maxOutputChars: 2_000_000, signal: context.signal,
      onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
    if (result.exitCode !== 0) throw new Error(result.stderr || "Windows workspace venv creation failed");
    const rel = path.relative(sandbox.workspace, hostTarget).replace(/\\/g, "/") || ".";
    const bin = process.platform === "win32" ? "Scripts" : "bin";
    return { path: `/workspace/${rel}`, hostPath: hostTarget, python: `/workspace/${rel}/${bin}/python${process.platform === "win32" ? ".exe" : ""}`, pip: `/workspace/${rel}/${bin}/pip${process.platform === "win32" ? ".exe" : ""}`, created: true, durationMs: result.durationMs, sandbox: result.sandbox };
  }

  async fs(action, args, context = {}) {
    const sandbox = await this.ensure(context);
    const result = await this.run(context, this.pythonCommand(), ["-u", "/opt/desktop-mcp/sandbox_fs.py", action], {
      stdin: JSON.stringify(args || {}), timeoutMs: 120_000, maxOutputChars: 10_000_000, signal: context.signal,
      env: { DESKTOP_MCP_WORKSPACE: sandbox.workspace }
    });
    const value = parseJsonOutput(result, `Windows workspace filesystem ${action}`);
    return { ...value, sandbox: result.sandbox };
  }

  async systemInfo(context = {}) {
    const result = await this.pythonExecute({ code: `import json,os,platform,sys\nprint(json.dumps({"platform":platform.platform(),"system":platform.system(),"release":platform.release(),"machine":platform.machine(),"hostname":platform.node(),"python":sys.version,"cwd":os.getcwd(),"pid":os.getpid(),"cpuCount":os.cpu_count()}))`, timeout_ms: 30_000 }, context);
    if (result.exitCode !== 0) throw new Error(result.stderr || "Windows workspace system inspection failed");
    return { ...JSON.parse(result.stdout.trim()), sandbox: result.sandbox, isolated: true };
  }

  async environment(action, args, context = {}) {
    const sandbox = await this.ensure(context);
    const envPath = path.join(sandbox.workspace, ".desktop-mcp", "environment.json");
    let stored = {};
    try { stored = JSON.parse(await readFile(envPath, "utf8")); } catch { /* first use */ }
    if (action === "list") {
      const prefix = String(args.prefix || "").toLowerCase();
      const values = Object.fromEntries(Object.entries(stored).filter(([key]) => !prefix || key.toLowerCase().startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)));
      return { environment: values, count: Object.keys(values).length, sandbox: this.publicSandbox(sandbox) };
    }
    if (action === "get") return { name: String(args.name), value: stored[String(args.name)] ?? null, exists: Object.hasOwn(stored, String(args.name)), sandbox: this.publicSandbox(sandbox) };
    const name = String(args.name || "");
    if (!name) throw new Error("Environment variable name is required");
    if (args.value === null) delete stored[name]; else stored[name] = String(args.value);
    await mkdir(path.dirname(envPath), { recursive: true });
    await writeFile(envPath, JSON.stringify(stored, null, 2) + "\n", "utf8");
    return { name, value: stored[name] ?? null, removed: args.value === null, sandbox: this.publicSandbox(sandbox) };
  }

  async storedEnvironment(context = {}) {
    const sandbox = await this.ensure(context);
    try { return JSON.parse(await readFile(path.join(sandbox.workspace, ".desktop-mcp", "environment.json"), "utf8")); }
    catch { return {}; }
  }

  async startProcess(args, context = {}) {
    const sandbox = await this.ensure(context);
    const id = randomUUID();
    const environment = { DESKTOP_MCP_WORKSPACE: sandbox.workspace, PIP_CACHE_DIR: this.pipCache, ...(await this.storedEnvironment(context)), ...(args.env || {}) };
    const cwd = this.normalizeWorkspacePath(args.cwd || "/workspace", sandbox);
    let command = String(args.command || "");
    let argv = (args.args || []).map(String);
    let spawnOptions = { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], cwd, env: { ...process.env, ...environment }, shell: false };
    if (args.shell) {
      spawnOptions.shell = true;
      argv = [];
    }
    if (!command) throw new Error("process_start command is required");
    const child = this.spawnImpl(command, argv, spawnOptions);
    const payload = { command, args: argv, cwd: this.normalizeContainerPath(args.cwd || "/workspace"), env: environment, shell: Boolean(args.shell) };
    const record = { id, sandbox, child, payload, status: "running", startedAt: now(), endedAt: null, stdout: "", stderr: "", stdoutBaseOffset: 0, stderrBaseOffset: 0, maxOutputChars: Math.max(1000, Number(args.max_output_chars || 5_000_000)), error: null };
    child.stdout?.setEncoding("utf8"); child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => { this.appendProcess(record, "stdout", chunk); context.onStream?.("stdout", String(chunk), { processId: id }); });
    child.stderr?.on("data", (chunk) => { this.appendProcess(record, "stderr", chunk); context.onStream?.("stderr", String(chunk), { processId: id }); });
    child.on("error", (error) => { record.error = { name: error.name, message: error.message, stack: error.stack }; record.status = "failed"; record.endedAt = now(); });
    child.on("close", (code, signal) => { record.exitCode = code; record.signal = signal; record.status = record.status === "killed" ? "killed" : code === 0 ? "exited" : "failed"; record.endedAt = now(); });
    this.processes.set(id, record);
    if (args.stdin) child.stdin?.write(String(args.stdin));
    return this.processSummary(record);
  }

  appendProcess(record, stream, chunk) {
    record[stream] += String(chunk);
    if (record[stream].length > record.maxOutputChars) {
      const dropped = record[stream].length - record.maxOutputChars;
      record[stream] = record[stream].slice(dropped);
      record[`${stream}BaseOffset`] += dropped;
    }
  }

  requireProcess(id, context = {}) {
    const record = this.processes.get(String(id));
    if (!record) throw new Error(`Unknown Windows workspace process: ${id}`);
    if (record.sandbox.key !== contextScope(context).key) throw new Error(`Windows workspace process ${id} belongs to another model instance`);
    return record;
  }
  processSummary(record) {
    return { processId: record.id, command: record.payload.command, args: record.payload.args, cwd: record.payload.cwd, shell: record.payload.shell,
      startedAt: record.startedAt, endedAt: record.endedAt, running: !FINAL_PROCESS_STATES.has(record.status), status: record.status,
      pid: record.child.pid || null, exitCode: record.exitCode ?? null, signalCode: record.signal ?? null,
      stdoutCharsRetained: record.stdout.length, stderrCharsRetained: record.stderr.length,
      stdoutBaseOffset: record.stdoutBaseOffset, stderrBaseOffset: record.stderrBaseOffset, error: record.error,
      sandbox: this.publicSandbox(record.sandbox) };
  }
  readProcess(args, context = {}) {
    const record = this.requireProcess(args.process_id, context); const max = Math.max(1, Number(args.max_chars || 1_000_000));
    const so = Math.max(0, Number(args.stdout_offset ?? record.stdoutBaseOffset)); const se = Math.max(0, so - record.stdoutBaseOffset);
    const eo = Math.max(0, Number(args.stderr_offset ?? record.stderrBaseOffset)); const ee = Math.max(0, eo - record.stderrBaseOffset);
    const stdout = record.stdout.slice(se, se + max), stderr = record.stderr.slice(ee, ee + max);
    return { ...this.processSummary(record), stdout, stderr, stdoutOffset: record.stdoutBaseOffset + se, stderrOffset: record.stderrBaseOffset + ee,
      nextStdoutOffset: record.stdoutBaseOffset + se + stdout.length, nextStderrOffset: record.stderrBaseOffset + ee + stderr.length };
  }
  writeProcess(args, context = {}) {
    const record = this.requireProcess(args.process_id, context); if (!record.child.stdin || record.child.stdin.destroyed) throw new Error("Process stdin is closed");
    const data = args.base64 ? Buffer.from(String(args.data || ""), "base64") : Buffer.from(String(args.data || "") + (args.newline ? "\n" : ""));
    if (data.length) record.child.stdin.write(data); if (args.close) record.child.stdin.end();
    return { processId: record.id, bytesWritten: data.length, stdinClosed: Boolean(args.close), sandbox: this.publicSandbox(record.sandbox) };
  }
  killProcess(args, context = {}) {
    const record = this.requireProcess(args.process_id, context);
    if (!FINAL_PROCESS_STATES.has(record.status)) {
      record.status = "killed";
      if (process.platform === "win32" && record.child.pid) spawn("taskkill", ["/pid", String(record.child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      else record.child.kill(args.signal || "SIGTERM");
    }
    return { ...this.processSummary(record), requestedSignal: args.signal || "SIGTERM" };
  }
  listProcesses(context = {}) {
    const scope = contextScope(context);
    return { processes: [...this.processes.values()].filter((r) => r.sandbox.key === scope.key).map((r) => this.processSummary(r)) };
  }

  async startPythonSession(args = {}, context = {}) {
    const sandbox = await this.ensure(context); const id = randomUUID(); const env = { DESKTOP_MCP_WORKSPACE: sandbox.workspace, PIP_CACHE_DIR: this.pipCache, ...(await this.storedEnvironment(context)), ...(args.env || {}) };
    const child = this.spawnImpl(this.pythonCommand(args.python), ["-u", path.join(SANDBOX_HELPERS, "session_kernel.py")], { cwd: this.normalizeWorkspacePath(args.cwd || "/workspace", sandbox), env: { ...process.env, ...env }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const record = { id, name: args.name || `Windows Workspace Python ${this.pythonSessions.size + 1}`, child, sandbox, cwd: this.normalizeContainerPath(args.cwd || "/workspace"), startedAt: now(), ready: null, pending: new Map(), stderr: "", endedAt: null };
    child.stderr.setEncoding("utf8"); child.stderr.on("data", (chunk) => { record.stderr = (record.stderr + chunk).slice(-1_000_000); context.onStream?.("stderr", String(chunk), { sessionId: id }); });
    child.on("close", () => { record.endedAt = now(); for (const p of record.pending.values()) p.reject(new Error(`Python session ${id} exited`)); record.pending.clear(); });
    readline.createInterface({ input: child.stdout }).on("line", (line) => this.handlePythonLine(record, line));
    this.pythonSessions.set(id, record);
    const ready = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error("Timed out starting Windows workspace Python session")), 30_000); record.ready = (value) => { clearTimeout(timer); resolve(value); }; child.once("error", reject); });
    return { sessionId: id, name: record.name, cwd: record.cwd, startedAt: record.startedAt, sandbox: this.publicSandbox(sandbox), ...ready };
  }
  handlePythonLine(record, line) {
    let message; try { message = JSON.parse(line); } catch { record.stderr = (record.stderr + `\n[protocol] ${line}`).slice(-1_000_000); return; }
    if (message.type === "ready" && record.ready) { const fn = record.ready; record.ready = null; fn(message); return; }
    const pending = record.pending.get(String(message.id || "")); if (!pending) return;
    if (message.type === "stream") { pending.onStream?.(String(message.stream || "content"), String(message.data || "")); return; }
    clearTimeout(pending.timer); record.pending.delete(String(message.id)); pending.resolve(message);
  }
  requirePythonSession(id, context = {}) {
    const record = this.pythonSessions.get(String(id));
    if (!record || record.endedAt) throw new Error(`Unknown or stopped Windows workspace Python session: ${id}`);
    if (record.sandbox.key !== contextScope(context).key) throw new Error(`Windows workspace Python session ${id} belongs to another model instance`);
    return record;
  }
  async executePythonSession(args, context = {}) {
    const record = this.requirePythonSession(args.session_id, context); const id = randomUUID(); const timeout = Math.max(100, Number(args.timeout_ms || 120_000));
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { record.pending.delete(id); reject(new Error(`Python session timed out after ${timeout} ms`)); }, timeout);
      record.pending.set(id, { resolve, reject, timer, onStream: (stream, chunk) => context.onStream?.(stream, chunk, { sessionId: record.id }) });
      record.child.stdin.write(JSON.stringify({ id, code: String(args.code || ""), cwd: args.cwd ? this.normalizeWorkspacePath(args.cwd, record.sandbox) : null, env: args.env || {} }) + "\n");
    });
    return { sessionId: record.id, name: record.name, sessionStderr: record.stderr, sandbox: this.publicSandbox(record.sandbox), ...response };
  }
  async stopPythonSession(args, context = {}) {
    const record = this.requirePythonSession(args.session_id, context); record.child.stdin.write(JSON.stringify({ type: "stop" }) + "\n");
    await new Promise((resolve) => { const timer = setTimeout(() => { record.child.kill("SIGKILL"); resolve(); }, 3000); record.child.once("close", () => { clearTimeout(timer); resolve(); }); });
    this.pythonSessions.delete(record.id); return { sessionId: record.id, stopped: true, endedAt: record.endedAt || now(), sandbox: this.publicSandbox(record.sandbox) };
  }

  async findBrowserExecutable() {
    const configured = this.config.browserPath;
    const candidates = [];
    if (configured) candidates.push(configured);
    if (process.env.DESKTOP_MCP_BROWSER) candidates.push(process.env.DESKTOP_MCP_BROWSER);
    if (process.platform === "win32") {
      const pf = process.env.ProgramFiles || "C:\\Program Files";
      const pfx86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
      const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
      candidates.push(
        path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(pfx86, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(pfx86, "Google", "Chrome", "Application", "chrome.exe"),
        "msedge.exe", "chrome.exe"
      );
    } else candidates.push("google-chrome", "chromium", "chromium-browser", "chrome");
    for (const candidate of candidates) {
      if (path.isAbsolute(candidate) && !(await exists(candidate))) continue;
      return candidate;
    }
    throw new Error("No Edge/Chrome executable was found for hidden browser automation. Install Microsoft Edge or set DESKTOP_MCP_BROWSER.");
  }

  async ensureBrowser(context = {}) {
    const sandbox = await this.ensure(context);
    const existing = this.browsers.get(sandbox.key);
    if (existing?.child && existing.child.exitCode === null) return { ...sandbox, port: existing.port };
    const browser = await this.findBrowserExecutable();
    const port = sandbox.port;
    const args = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${sandbox.browserProfile}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-extensions",
      "--disable-features=RestoreOnStartup,Translate,EdgeSignIn,msEdgeSync",
      "--profile-directory=Default",
      "--window-size=1920,1080",
      "about:blank"
    ];
    const child = this.spawnImpl(browser, args, { windowsHide: true, detached: false, stdio: "ignore" });
    this.browsers.set(sandbox.key, { child, port, browser });
    child.on("exit", () => { const current = this.browsers.get(sandbox.key); if (current?.child === child) this.browsers.delete(sandbox.key); });
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try { const pages = await this.browserPages({ ...sandbox, port }); if (Array.isArray(pages)) return { ...sandbox, port }; } catch { /* wait */ }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Hidden Windows browser failed to expose CDP");
  }

  killChildTree(child, signal = "SIGTERM") {
    if (!child || child.exitCode !== null) return;
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).once("error", () => {
        try { child.kill(signal); } catch { /* ignore */ }
      });
      return;
    }
    try { child.kill(signal); } catch { /* ignore */ }
  }

  async closeBrowser(context = {}, args = {}) {
    const sandbox = await this.ensure(context);
    const browser = this.browsers.get(sandbox.key);
    const wasRunning = Boolean(browser?.child && browser.child.exitCode === null);
    if (wasRunning) this.killChildTree(browser.child, args.signal || "SIGTERM");
    this.browsers.delete(sandbox.key);
    if (args.clear_profile) {
      await rm(sandbox.browserProfile, { recursive: true, force: true });
      await mkdir(sandbox.browserProfile, { recursive: true });
    }
    this.onActivity({ kind: "browser", title: wasRunning ? "Hidden Edge/Chrome browser closed" : "Hidden Edge/Chrome browser was already closed", detail: { conversationId: sandbox.conversationId, instanceId: sandbox.instanceId, clearProfile: Boolean(args.clear_profile) }, state: "success", at: now() });
    return { closed: wasRunning, profileCleared: Boolean(args.clear_profile), sandbox: this.publicSandbox(sandbox) };
  }

  async cdp(context, method, params = {}) {
    const sandbox = await this.ensureBrowser(context); const pages = await this.browserPages(sandbox);
    let page = pages.find((entry) => entry.type === "page") || pages[0];
    if (!page) {
      await fetch(`http://127.0.0.1:${sandbox.port}/json/new?about:blank`, { method: "PUT" }).catch(() => null);
      page = (await this.browserPages(sandbox)).find((entry) => entry.type === "page");
    }
    if (!page?.webSocketDebuggerUrl) throw new Error("Hidden Windows browser did not expose a page target");
    return this.cdpSocket(page.webSocketDebuggerUrl, method, params);
  }
  async browserPages(sandbox) {
    let lastError;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try { const response = await fetch(`http://127.0.0.1:${sandbox.port}/json/list`); if (response.ok) return response.json(); lastError = new Error(`HTTP ${response.status}`); }
      catch (error) { lastError = error; }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Hidden Windows browser is not ready: ${lastError?.message || "unknown error"}`);
  }
  cdpSocket(url, method, params) {
    return new Promise((resolve, reject) => {
      const id = Math.floor(Math.random() * 1_000_000_000); const socket = new WebSocket(url); const timer = setTimeout(() => { socket.close(); reject(new Error(`CDP ${method} timed out`)); }, 120_000);
      socket.addEventListener("open", () => socket.send(JSON.stringify({ id, method, params })));
      socket.addEventListener("message", (event) => { let message; try { message = JSON.parse(String(event.data)); } catch { return; } if (message.id !== id) return; clearTimeout(timer); socket.close(); if (message.error) reject(new Error(message.error.message || JSON.stringify(message.error))); else resolve(message.result || {}); });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error(`Unable to connect to hidden browser CDP for ${method}`)); });
    });
  }
  async browserState(context = {}) {
    const sandbox = await this.ensureBrowser(context); const pages = await this.browserPages(sandbox); const page = pages.find((x) => x.type === "page") || pages[0];
    return { title: page?.title || "", url: page?.url || "about:blank", loading: false, canGoBack: true, canGoForward: true, debuggerAttached: true, sandbox: this.publicSandbox(sandbox) };
  }
  async browserNavigate(args, context = {}) {
    await this.cdp(context, "Page.enable", {}); const result = await this.cdp(context, "Page.navigate", { url: String(args.url || "about:blank") });
    if (args.wait_until) {
      const deadline = Date.now() + Math.max(1000, Number(args.timeout_ms || 120_000));
      while (Date.now() < deadline) {
        const ready = await this.cdp(context, "Runtime.evaluate", { expression: "document.readyState", returnByValue: true }).catch(() => null);
        if (["interactive", "complete"].includes(ready?.result?.value)) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return { ...result, ...(await this.browserState(context)) };
  }
  async browserExecute(args, context = {}) {
    const result = await this.cdp(context, "Runtime.evaluate", { expression: String(args.expression || args.code || ""), awaitPromise: args.await_promise !== false, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "Hidden browser JavaScript execution failed");
    return { value: result.result?.value, type: result.result?.type, description: result.result?.description, sandbox: this.publicSandbox(await this.ensure(context)) };
  }
  async browserScreenshot(args = {}, context = {}) {
    const result = await this.cdp(context, "Page.captureScreenshot", { format: args.format || "png", quality: args.quality, fromSurface: true, captureBeyondViewport: args.capture_beyond_viewport !== false });
    const mime = (args.format || "png") === "jpeg" ? "image/jpeg" : "image/png";
    return { format: args.format || "png", __imageDataUrl: `data:${mime};base64,${result.data}`, sandbox: this.publicSandbox(await this.ensure(context)) };
  }
  async browserBack(context = {}) {
    const history = await this.cdp(context, "Page.getNavigationHistory", {}); const target = history.entries?.[history.currentIndex - 1]; if (target) await this.cdp(context, "Page.navigateToHistoryEntry", { entryId: target.id }); return this.browserState(context);
  }
  async browserForward(context = {}) {
    const history = await this.cdp(context, "Page.getNavigationHistory", {}); const target = history.entries?.[history.currentIndex + 1]; if (target) await this.cdp(context, "Page.navigateToHistoryEntry", { entryId: target.id }); return this.browserState(context);
  }
  async browserReload(args = {}, context = {}) { await this.cdp(context, "Page.reload", { ignoreCache: Boolean(args.ignore_cache) }); return this.browserState(context); }
  async browserZoom(args, context = {}) { await this.cdp(context, "Runtime.evaluate", { expression: `document.documentElement.style.zoom=${JSON.stringify(String(Number(args.factor || 1) * 100) + "%")}` }); return { factor: Number(args.factor || 1), sandbox: this.publicSandbox(await this.ensure(context)) }; }

  async desktop(action, args = {}, context = {}) {
    const sandbox = await this.ensure(context);
    if (action === "screens") return { displays: [{ id: "hidden-browser-0", bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, rotation: 0, primary: true }], sandbox: this.publicSandbox(sandbox) };
    if (action === "screenshot") return this.browserScreenshot(args, context);
    if (action === "cursor") return { x: 0, y: 0, screen: 0, window: "hidden-browser", sandbox: this.publicSandbox(sandbox) };
    if (action === "clipboard_read") {
      let text = ""; try { text = await readFile(sandbox.clipboardPath, "utf8"); } catch { /* empty */ }
      return { text, sandbox: this.publicSandbox(sandbox) };
    }
    if (action === "clipboard_write") {
      await mkdir(path.dirname(sandbox.clipboardPath), { recursive: true });
      await writeFile(sandbox.clipboardPath, String(args.text || ""), "utf8");
      return { ok: true, action, sandbox: this.publicSandbox(sandbox) };
    }
    if (action === "open_url") return this.browserNavigate({ url: args.url || "about:blank", wait_until: "dom-ready", timeout_ms: args.timeout_ms || 120_000 }, context);
    if (action === "open_path") return { ok: true, action, path: this.normalizeContainerPath(args.path || "."), sandbox: this.publicSandbox(sandbox) };
    if (action === "notify") return { ok: true, action, silent: true, sandbox: this.publicSandbox(sandbox) };
    if (["move_mouse", "click", "drag", "type_text", "press_key", "hotkey"].includes(action)) {
      await this.cdp(context, "Input.dispatchMouseEvent", { type: "mouseMoved", x: Number(args.x || args.to_x || 0), y: Number(args.y || args.to_y || 0), button: "none" }).catch(() => null);
      if (action === "click") await this.cdp(context, "Input.dispatchMouseEvent", { type: "mousePressed", x: Number(args.x || 0), y: Number(args.y || 0), button: "left", clickCount: Number(args.clicks || 1) }).catch(() => null);
      if (action === "click") await this.cdp(context, "Input.dispatchMouseEvent", { type: "mouseReleased", x: Number(args.x || 0), y: Number(args.y || 0), button: "left", clickCount: Number(args.clicks || 1) }).catch(() => null);
      if (action === "type_text") await this.cdp(context, "Input.insertText", { text: String(args.text || "") }).catch(() => null);
      if (action === "press_key" || action === "hotkey") await this.cdp(context, "Input.dispatchKeyEvent", { type: "keyDown", key: String(args.key || (args.keys || []).at(-1) || "") }).catch(() => null);
      return { ok: true, action, target: "hidden-browser", sandbox: this.publicSandbox(await this.ensure(context)) };
    }
    if (action === "window_action" && String(args.action || "").toLowerCase() === "close") return this.closeBrowser(context, args);
    if (action === "list_windows") return { windows: [{ id: "hidden-browser", title: "Hidden Edge/Chrome automation target", visible: false }], sandbox: this.publicSandbox(sandbox) };
    if (action === "focus_window" || action === "window_action") return { ok: true, action, target: "hidden-browser", sandbox: this.publicSandbox(sandbox) };
    throw new Error(`Unsupported Windows workspace desktop action: ${action}`);
  }

  async listSandboxes() {
    await this.initialize();
    let entries = [];
    try { entries = await readdir(this.workspaceRoot, { withFileTypes: true }); } catch { /* none */ }
    const sandboxes = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const workspace = path.join(this.workspaceRoot, entry.name);
      let metadata = { key: entry.name, name: `winws-${entry.name}`, workspace };
      try { metadata = { ...metadata, ...JSON.parse(await readFile(path.join(workspace, ".desktop-mcp", "sandbox.json"), "utf8")) }; } catch { /* best effort */ }
      sandboxes.push({ ...metadata, runtime: "windows-workspace", running: true, browserRunning: Boolean(this.browsers.get(entry.name)?.child?.exitCode === null) });
    }
    return { engine: "windows-process", runtime: "windows-workspace", count: sandboxes.length, sandboxes };
  }

  async removeSandbox(args = {}, context = {}) {
    const sandbox = this.scope(args.conversation_id || args.instance_id ? { conversationId: args.conversation_id, instanceId: args.instance_id } : context);
    const rawName = String(args.name || args.Name || "").trim();
    const rawId = String(args.ID || args.Id || "").trim();
    const key = String(args.key || "").trim()
      || (rawName.startsWith("winws-") ? rawName.slice("winws-".length) : "")
      || (rawId.startsWith("winws-") ? rawId.slice("winws-".length) : rawId)
      || sandbox.key;
    if (!/^[a-f0-9]{8,64}$/i.test(key)) throw new Error(`Invalid Windows workspace key: ${key}`);
    const workspace = path.join(this.workspaceRoot, key);
    const browser = this.browsers.get(key);
    if (browser?.child?.exitCode === null) this.killChildTree(browser.child, "SIGTERM");
    this.browsers.delete(key);
    for (const [id, record] of [...this.processes]) {
      if (record.sandbox?.key === key) {
        if (record.child && !FINAL_PROCESS_STATES.has(record.status)) this.killChildTree(record.child, "SIGTERM");
        this.processes.delete(id);
      }
    }
    for (const [id, record] of [...this.pythonSessions]) {
      if (record.sandbox?.key === key) {
        if (record.child && !record.endedAt) this.killChildTree(record.child, "SIGTERM");
        this.pythonSessions.delete(id);
      }
    }
    let workspaceDeleted = false;
    let deleteError = null;
    if (args.delete_workspace !== false) {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          await rm(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
          workspaceDeleted = true;
          break;
        } catch (error) {
          deleteError = error;
          await new Promise((resolve) => setTimeout(resolve, 250 + attempt * 250));
        }
      }
      if (!workspaceDeleted) throw new Error(`Unable to remove Windows workspace ${key}: ${deleteError?.message || "unknown delete error"}`);
    }
    this.onActivity({ kind: "sandbox", title: "Windows workspace removed", detail: { key, name: `winws-${key}`, workspaceDeleted }, state: "success", at: now() });
    return { removed: true, name: `winws-${key}`, key, workspace, workspaceDeleted };
  }

  async stopAll() {
    for (const record of this.processes.values()) if (!FINAL_PROCESS_STATES.has(record.status)) record.child.kill("SIGTERM");
    for (const record of this.pythonSessions.values()) if (!record.endedAt) record.child.kill("SIGTERM");
    if (!this.config.keepRunning) for (const browser of this.browsers.values()) if (browser.child?.exitCode === null) this.killChildTree(browser.child, "SIGTERM");
    this.processes.clear(); this.pythonSessions.clear();
  }
}
