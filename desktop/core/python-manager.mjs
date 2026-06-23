import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { mergedEnv } from "./process-manager.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KERNEL = path.resolve(HERE, "../python/session_kernel.py");

function candidatePythons(preferred) {
  if (preferred) return [String(preferred)];
  if (process.env.DESKTOP_MCP_PYTHON) return [process.env.DESKTOP_MCP_PYTHON];
  return process.platform === "win32"
    ? ["py", "python", "python3"]
    : ["python3", "python"];
}

function runProcess(command, args, options = {}) {
  const timeoutMs = Math.max(0, Number(options.timeoutMs ?? 120_000));
  const maxOutputChars = Math.max(1000, Number(options.maxOutputChars ?? 2_000_000));
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || undefined,
      env: mergedEnv(options.env),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let timer = null;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      options.onStdout?.(String(chunk));
      options.onOutput?.("stdout", String(chunk));
      if (stdout.length > maxOutputChars) stdout = stdout.slice(-maxOutputChars);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      options.onStderr?.(String(chunk));
      options.onOutput?.("stderr", String(chunk));
      if (stderr.length > maxOutputChars) stderr = stderr.slice(-maxOutputChars);
    });
    const abort = () => {
      if (process.platform === "win32" && child.pid) {
        spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      } else {
        child.kill("SIGTERM");
      }
    };
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener("abort", abort, { once: true });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener?.("abort", abort);
      resolve({
        command,
        args,
        pid: child.pid ?? null,
        exitCode: code,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr
      });
    });
    if (options.stdin !== undefined) child.stdin.end(String(options.stdin));
    else child.stdin.end();
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        if (process.platform === "win32" && child.pid) {
          spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
        } else {
          child.kill("SIGKILL");
        }
      }, timeoutMs);
    }
  });
}

async function resolvePython(preferred) {
  const errors = [];
  for (const candidate of candidatePythons(preferred)) {
    const prefix = candidate.toLowerCase() === "py" ? ["-3"] : [];
    try {
      const result = await runProcess(candidate, [...prefix, "-c", "import sys; print(sys.executable)"], { timeoutMs: 10_000, maxOutputChars: 10000 });
      if (result.exitCode === 0 && result.stdout.trim()) {
        return { command: candidate, prefix, executable: result.stdout.trim() };
      }
      errors.push(`${candidate}: ${result.stderr.trim() || `exit ${result.exitCode}`}`);
    } catch (error) {
      errors.push(`${candidate}: ${error.message}`);
    }
  }
  throw new Error(`No usable Python interpreter was found. ${errors.join("; ")}`);
}

function venvPaths(root) {
  const absolute = path.resolve(root);
  if (process.platform === "win32") {
    return { path: absolute, python: path.join(absolute, "Scripts", "python.exe"), pip: path.join(absolute, "Scripts", "pip.exe") };
  }
  return { path: absolute, python: path.join(absolute, "bin", "python"), pip: path.join(absolute, "bin", "pip") };
}

export class PythonManager {
  constructor() {
    this.sessions = new Map();
  }

  async info(args = {}) {
    const python = await resolvePython(args.python);
    const code = `import json, os, platform, site, sys, sysconfig\nprint(json.dumps({\n"executable": sys.executable, "version": sys.version, "versionInfo": list(sys.version_info),\n"implementation": platform.python_implementation(), "platform": platform.platform(),\n"prefix": sys.prefix, "basePrefix": sys.base_prefix, "path": sys.path,\n"sitePackages": site.getsitepackages() if hasattr(site, "getsitepackages") else [],\n"userSite": site.getusersitepackages(), "configVars": {"SOABI": sysconfig.get_config_var("SOABI")},\n"cwd": os.getcwd()\n}))`;
    const result = await runProcess(python.command, [...python.prefix, "-c", code], { timeoutMs: 15_000, maxOutputChars: 500_000 });
    if (result.exitCode !== 0) throw new Error(result.stderr || `Python exited with code ${result.exitCode}`);
    const details = JSON.parse(result.stdout.trim());
    const pip = await runProcess(python.command, [...python.prefix, "-m", "pip", "--version"], { timeoutMs: 15_000, maxOutputChars: 100_000 }).catch((error) => ({ exitCode: -1, stdout: "", stderr: error.message }));
    return { ...details, command: python.command, commandPrefix: python.prefix, pip: pip.exitCode === 0 ? pip.stdout.trim() : null, pipError: pip.exitCode === 0 ? null : pip.stderr.trim() };
  }

  async execute(args, context = {}) {
    const python = await resolvePython(args.python);
    const argv = [...python.prefix, "-u", "-c", String(args.code), ...(Array.isArray(args.args) ? args.args.map(String) : [])];
    return runProcess(python.command, argv, {
      cwd: args.cwd,
      env: args.env,
      stdin: args.stdin,
      timeoutMs: args.timeout_ms ?? 120_000,
      maxOutputChars: args.max_output_chars ?? 2_000_000,
      signal: context.signal,
      onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
  }

  async startSession(args = {}, context = {}) {
    await access(KERNEL);
    const python = await resolvePython(args.python);
    const id = randomUUID();
    const child = spawn(python.command, [...python.prefix, "-u", KERNEL], {
      cwd: args.cwd || undefined,
      env: mergedEnv(args.env),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    const record = {
      id,
      name: args.name || `Python ${this.sessions.size + 1}`,
      child,
      python,
      cwd: args.cwd || process.cwd(),
      startedAt: new Date().toISOString(),
      ready: null,
      pending: new Map(),
      stderr: "",
      endedAt: null,
      error: null
    };
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      record.stderr = (record.stderr + chunk).slice(-1_000_000);
      context.onStream?.("stderr", String(chunk), { sessionId: id });
    });
    child.on("error", (error) => { record.error = error; this.rejectAll(record, error); });
    child.on("close", () => {
      record.endedAt = new Date().toISOString();
      this.rejectAll(record, new Error(`Python session ${id} exited`));
    });
    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", (line) => this.handleLine(record, line));
    this.sessions.set(id, record);
    const ready = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out starting Python session")), 15_000);
      record.ready = (value) => { clearTimeout(timer); resolve(value); };
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
    });
    return { sessionId: id, name: record.name, cwd: record.cwd, startedAt: record.startedAt, ...ready };
  }

  handleLine(record, line) {
    let message;
    try { message = JSON.parse(line); }
    catch {
      record.stderr = (record.stderr + `\n[protocol] ${line}`).slice(-1_000_000);
      return;
    }
    if (message.type === "ready" && record.ready) {
      const ready = record.ready;
      record.ready = null;
      ready(message);
      return;
    }
    const pending = record.pending.get(String(message.id || ""));
    if (!pending) return;
    if (message.type === "stream") {
      pending.onStream?.(String(message.stream || "content"), String(message.data || ""));
      return;
    }
    clearTimeout(pending.timer);
    record.pending.delete(String(message.id));
    pending.resolve(message);
  }

  rejectAll(record, error) {
    for (const pending of record.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    record.pending.clear();
  }

  requireSession(id) {
    const record = this.sessions.get(String(id));
    if (!record) throw new Error(`Unknown Python session: ${id}`);
    if (record.endedAt || record.child.exitCode !== null) throw new Error(`Python session ${id} is no longer running`);
    return record;
  }

  async executeSession(args, context = {}) {
    const record = this.requireSession(args.session_id);
    const id = randomUUID();
    const timeoutMs = Math.max(100, Number(args.timeout_ms ?? 120_000));
    const response = await new Promise((resolve, reject) => {
      const abort = () => {
        record.pending.delete(id);
        reject(new Error("Python session execution cancelled"));
      };
      if (context.signal?.aborted) return abort();
      context.signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => {
        record.pending.delete(id);
        reject(new Error(`Python session execution timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      record.pending.set(id, {
        resolve: (value) => {
          context.signal?.removeEventListener?.("abort", abort);
          resolve(value);
        },
        reject: (error) => {
          context.signal?.removeEventListener?.("abort", abort);
          reject(error);
        },
        onStream: (stream, chunk) => context.onStream?.(stream, chunk, { sessionId: record.id }),
        timer
      });
      record.child.stdin.write(JSON.stringify({ id, code: String(args.code), cwd: args.cwd || null, env: args.env || {} }) + "\n", (error) => {
        if (!error) return;
        clearTimeout(timer);
        record.pending.delete(id);
        reject(error);
      });
    });
    return { sessionId: record.id, name: record.name, sessionStderr: record.stderr, ...response };
  }

  async stopSession(args) {
    const record = this.requireSession(args.session_id);
    record.child.stdin.write(JSON.stringify({ type: "stop" }) + "\n");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        record.child.kill("SIGKILL");
        resolve();
      }, 3000);
      record.child.once("close", () => { clearTimeout(timer); resolve(); });
    });
    this.sessions.delete(record.id);
    return { sessionId: record.id, stopped: true, endedAt: record.endedAt || new Date().toISOString() };
  }

  async createVenv(args, context = {}) {
    const python = await resolvePython(args.python);
    const root = path.resolve(String(args.path));
    await mkdir(path.dirname(root), { recursive: true });
    const flags = [];
    if (args.system_site_packages) flags.push("--system-site-packages");
    if (args.clear) flags.push("--clear");
    if (args.upgrade_deps) flags.push("--upgrade-deps");
    const result = await runProcess(python.command, [...python.prefix, "-m", "venv", ...flags, root], {
      timeoutMs: args.timeout_ms ?? 600_000,
      maxOutputChars: 2_000_000,
      signal: context.signal,
      onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
    if (result.exitCode !== 0) throw new Error(result.stderr || `venv exited with code ${result.exitCode}`);
    return { ...venvPaths(root), created: true, durationMs: result.durationMs, stdout: result.stdout, stderr: result.stderr };
  }

  async pip(args, context = {}) {
    const python = await resolvePython(args.python);
    return runProcess(python.command, [...python.prefix, "-m", "pip", ...args.args.map(String)], {
      cwd: args.cwd,
      env: args.env,
      timeoutMs: args.timeout_ms ?? 600_000,
      maxOutputChars: 5_000_000,
      signal: context.signal,
      onOutput: (stream, chunk) => context.onStream?.(stream, chunk)
    });
  }

  listSessions() {
    return [...this.sessions.values()].map((record) => ({
      sessionId: record.id,
      name: record.name,
      pid: record.child.pid,
      cwd: record.cwd,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      running: record.child.exitCode === null && !record.endedAt
    }));
  }

  async stopAll() {
    await Promise.all([...this.sessions.values()].map(async (record) => {
      if (record.child.exitCode === null) record.child.kill("SIGTERM");
    }));
    this.sessions.clear();
  }
}

export { resolvePython, runProcess, venvPaths };
