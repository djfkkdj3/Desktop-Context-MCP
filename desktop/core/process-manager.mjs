import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import process from "node:process";

function truncateTail(value, maxChars) {
  if (value.length <= maxChars) return { value, truncated: false, dropped: 0 };
  const dropped = value.length - maxChars;
  return { value: value.slice(dropped), truncated: true, dropped };
}

function commandForShell(command, requestedShell) {
  if (requestedShell) return requestedShell;
  if (process.platform === "win32") return process.env.ComSpec || "cmd.exe";
  return process.env.SHELL || "/bin/sh";
}

function shellArgs(shell, command) {
  const lower = shell.toLowerCase();
  if (process.platform === "win32") {
    if (lower.endsWith("powershell.exe") || lower.endsWith("pwsh.exe") || lower === "powershell" || lower === "pwsh") {
      return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command];
    }
    return ["/d", "/s", "/c", command];
  }
  return ["-lc", command];
}

function mergedEnv(extra) {
  const env = { ...process.env };
  if (extra && typeof extra === "object") {
    for (const [key, value] of Object.entries(extra)) env[key] = String(value);
  }
  return env;
}

function serializeExit(child) {
  return {
    pid: child.pid ?? null,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
    killed: child.killed
  };
}

export class ProcessManager {
  constructor() {
    this.processes = new Map();
  }

  async executeShell(args, context = {}) {
    const shell = commandForShell(String(args.command), args.shell ? String(args.shell) : "");
    const argv = shellArgs(shell, String(args.command));
    const maxOutputChars = Math.max(1000, Number(args.max_output_chars ?? 2_000_000));
    const timeoutMs = Math.max(0, Number(args.timeout_ms ?? 120_000));
    const startedAt = Date.now();
    const child = spawn(shell, argv, {
      cwd: args.cwd || undefined,
      env: mergedEnv(args.env),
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
      context.onStream?.("stdout", String(chunk));
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      context.onStream?.("stderr", String(chunk));
    });
    if (args.stdin !== undefined) child.stdin.end(String(args.stdin));
    else child.stdin.end();

    const outcome = await new Promise((resolve, reject) => {
      const abort = () => {
        timedOut = false;
        this.killChildTree(child.pid, "SIGTERM").catch(() => child.kill("SIGTERM"));
      };
      if (context.signal?.aborted) abort();
      else context.signal?.addEventListener("abort", abort, { once: true });
      child.once("error", reject);
      child.once("close", (code, signal) => {
        context.signal?.removeEventListener?.("abort", abort);
        resolve({ code, signal });
      });
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          this.killChildTree(child.pid, "SIGTERM").catch(() => child.kill("SIGTERM"));
        }, timeoutMs);
      }
    }).finally(() => { if (timer) clearTimeout(timer); });

    const stdoutResult = truncateTail(stdout, maxOutputChars);
    const stderrResult = truncateTail(stderr, maxOutputChars);
    return {
      command: String(args.command),
      shell,
      cwd: args.cwd || process.cwd(),
      pid: child.pid ?? null,
      exitCode: outcome.code,
      signal: outcome.signal,
      timedOut,
      durationMs: Date.now() - startedAt,
      stdout: stdoutResult.value,
      stderr: stderrResult.value,
      stdoutTruncated: stdoutResult.truncated,
      stderrTruncated: stderrResult.truncated,
      stdoutDroppedChars: stdoutResult.dropped,
      stderrDroppedChars: stderrResult.dropped
    };
  }

  start(args, context = {}) {
    const id = randomUUID();
    const command = String(args.command);
    const argv = Array.isArray(args.args) ? args.args.map(String) : [];
    const shell = Boolean(args.shell);
    const maxOutputChars = Math.max(1000, Number(args.max_output_chars ?? 5_000_000));
    const child = spawn(command, argv, {
      cwd: args.cwd || undefined,
      env: mergedEnv(args.env),
      shell,
      detached: Boolean(args.detached),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    const record = {
      id,
      child,
      command,
      args: argv,
      cwd: args.cwd || process.cwd(),
      shell,
      detached: Boolean(args.detached),
      startedAt: new Date().toISOString(),
      endedAt: null,
      stdout: "",
      stderr: "",
      stdoutBaseOffset: 0,
      stderrBaseOffset: 0,
      maxOutputChars,
      error: null
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      this.append(record, "stdout", chunk);
      context.onStream?.("stdout", String(chunk), { processId: id });
    });
    child.stderr.on("data", (chunk) => {
      this.append(record, "stderr", chunk);
      context.onStream?.("stderr", String(chunk), { processId: id });
    });
    child.on("error", (error) => { record.error = { name: error.name, message: error.message, stack: error.stack }; });
    child.on("close", () => { record.endedAt = new Date().toISOString(); });
    this.processes.set(id, record);
    return this.summary(record);
  }

  append(record, stream, chunk) {
    record[stream] += String(chunk);
    if (record[stream].length <= record.maxOutputChars) return;
    const drop = record[stream].length - record.maxOutputChars;
    record[stream] = record[stream].slice(drop);
    record[`${stream}BaseOffset`] += drop;
  }

  require(id) {
    const record = this.processes.get(String(id));
    if (!record) throw new Error(`Unknown managed process: ${id}`);
    return record;
  }

  summary(record) {
    return {
      processId: record.id,
      command: record.command,
      args: record.args,
      cwd: record.cwd,
      shell: record.shell,
      detached: record.detached,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      running: record.child.exitCode === null && record.child.signalCode === null && !record.error,
      ...serializeExit(record.child),
      stdoutCharsRetained: record.stdout.length,
      stderrCharsRetained: record.stderr.length,
      stdoutBaseOffset: record.stdoutBaseOffset,
      stderrBaseOffset: record.stderrBaseOffset,
      error: record.error
    };
  }

  read(args) {
    const record = this.require(args.process_id);
    const maxChars = Math.max(1, Number(args.max_chars ?? 1_000_000));
    const requestedStdout = Math.max(0, Number(args.stdout_offset ?? record.stdoutBaseOffset));
    const requestedStderr = Math.max(0, Number(args.stderr_offset ?? record.stderrBaseOffset));
    const stdoutStart = Math.max(0, requestedStdout - record.stdoutBaseOffset);
    const stderrStart = Math.max(0, requestedStderr - record.stderrBaseOffset);
    const stdout = record.stdout.slice(stdoutStart, stdoutStart + maxChars);
    const stderr = record.stderr.slice(stderrStart, stderrStart + maxChars);
    return {
      ...this.summary(record),
      stdout,
      stderr,
      stdoutOffset: record.stdoutBaseOffset + stdoutStart,
      stderrOffset: record.stderrBaseOffset + stderrStart,
      nextStdoutOffset: record.stdoutBaseOffset + stdoutStart + stdout.length,
      nextStderrOffset: record.stderrBaseOffset + stderrStart + stderr.length,
      stdoutOffsetWasDropped: requestedStdout < record.stdoutBaseOffset,
      stderrOffsetWasDropped: requestedStderr < record.stderrBaseOffset
    };
  }

  write(args) {
    const record = this.require(args.process_id);
    if (!record.child.stdin || record.child.stdin.destroyed) throw new Error("Process stdin is closed");
    const data = args.base64 ? Buffer.from(String(args.data || ""), "base64") : String(args.data || "") + (args.newline ? "\n" : "");
    if (data.length) record.child.stdin.write(data);
    if (args.close) record.child.stdin.end();
    return { processId: record.id, bytesWritten: Buffer.byteLength(data), stdinClosed: Boolean(args.close) };
  }

  async kill(args) {
    const record = this.require(args.process_id);
    const signal = args.signal || "SIGTERM";
    if (args.tree !== false) await this.killChildTree(record.child.pid, signal);
    else record.child.kill(signal);
    return { ...this.summary(record), requestedSignal: signal };
  }

  async killChildTree(pid, signal = "SIGTERM") {
    if (!pid) return;
    if (process.platform === "win32") {
      await new Promise((resolve) => {
        const killer = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
        killer.once("close", resolve);
        killer.once("error", resolve);
      });
      return;
    }
    try { process.kill(-pid, signal); }
    catch {
      try { process.kill(pid, signal); } catch { /* already gone */ }
    }
  }

  list() {
    return { processes: [...this.processes.values()].map((record) => this.summary(record)) };
  }

  async stopAll() {
    await Promise.all([...this.processes.values()].map(async (record) => {
      if (record.child.exitCode === null && record.child.signalCode === null) {
        await this.killChildTree(record.child.pid, "SIGTERM");
      }
    }));
  }
}

export { mergedEnv };
