import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePython, runProcess } from "./python-manager.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOST_RUNNER = path.resolve(HERE, "../python/dynamic_tool_runner.py");
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function now() { return new Date().toISOString(); }
function jsonClone(value) { return JSON.parse(JSON.stringify(value)); }
function normalizeSchema(value) {
  const schema = value && typeof value === "object" && !Array.isArray(value) ? jsonClone(value) : {};
  if (!schema.type) schema.type = "object";
  if (schema.type !== "object") throw new Error("Dynamic tool input_schema.type must be 'object'");
  if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) schema.properties = {};
  if (!Array.isArray(schema.required)) schema.required = [];
  if (schema.additionalProperties === undefined) schema.additionalProperties = false;
  return schema;
}
function conversationId(context = {}) { return String(context.conversationId || context.conversation_id || "default-conversation").trim() || "default-conversation"; }
function conversationKey(id) { return createHash("sha256").update(id).digest("hex").slice(0, 32); }
function scopeKind(args = {}, fallback = "conversation") {
  const value = String(args.scope || fallback).toLowerCase();
  if (!["conversation", "global", "all"].includes(value)) throw new Error("scope must be conversation, global, or all");
  return value;
}
function publicTool(record, includeSource = false) {
  return {
    name: record.name,
    description: record.description,
    inputSchema: record.inputSchema,
    timeoutMs: record.timeoutMs,
    python: record.python || null,
    scope: record.scope || "conversation",
    ownerConversationId: record.ownerConversationId || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastUsedAt: record.lastUsedAt || null,
    invocationCount: record.invocationCount || 0,
    sourceHash: record.sourceHash,
    ...(includeSource ? { pythonCode: record.pythonCode, sourceFile: record.sourceFile } : {})
  };
}
function parseRunnerOutput(result, action) {
  const text = String(result.stdout || "").trim();
  let payload = null;
  try { payload = JSON.parse(text.split(/\r?\n/).filter(Boolean).at(-1) || "null"); } catch { /* below */ }
  if (!payload || result.exitCode !== 0 || !payload.ok) {
    const detail = payload?.error?.traceback || payload?.error?.message || result.stderr || text || `Python exited with code ${result.exitCode}`;
    throw new Error(`${action} failed: ${detail}`);
  }
  return payload;
}
function sourceAnalysis(code) {
  const lines = String(code || "").split(/\r?\n/);
  const imports = [], functions = [], classes = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    let match = /^\s*(?:from\s+([\w.]+)\s+import\s+(.+)|import\s+(.+))/.exec(line);
    if (match) imports.push({ line: index + 1, module: match[1] || match[3], names: match[2] || null });
    match = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(line);
    if (match) functions.push({ line: index + 1, name: match[1], parameters: match[2] });
    match = /^\s*class\s+([A-Za-z_]\w*)/.exec(line);
    if (match) classes.push({ line: index + 1, name: match[1] });
  }
  return { lineCount: lines.length, characterCount: String(code || "").length, imports, functions, classes, hasMain: functions.some((item) => item.name === "main") };
}

export class DynamicToolRegistry {
  constructor({ rootDir, pythonManager, sandboxManager = null, staticToolNames = new Set(), onChanged = () => {} }) {
    this.rootDir = path.resolve(rootDir);
    this.pythonManager = pythonManager;
    this.sandboxManager = sandboxManager;
    this.staticToolNames = new Set(staticToolNames);
    this.onChanged = onChanged;
    this.manifests = new Map();
    this.writeQueues = new Map();
    this.operationQueues = new Map();
  }

  scope(context = {}, kind = "conversation") {
    if (kind === "global") {
      const root = path.join(this.rootDir, "global");
      return { id: "global", key: "global", kind: "global", root, manifestPath: path.join(root, "manifest.json"), toolsDir: path.join(root, "tools") };
    }
    const id = conversationId(context), key = `conversation-${conversationKey(id)}`, root = path.join(this.rootDir, "conversations", conversationKey(id));
    return { id, key, kind: "conversation", root, manifestPath: path.join(root, "manifest.json"), toolsDir: path.join(root, "tools") };
  }

  async loadScope(context = {}, kind = "conversation") {
    const scope = this.scope(context, kind);
    if (this.manifests.has(scope.key)) return { scope, manifest: this.manifests.get(scope.key) };
    let manifest = { version: 2, scope: kind, conversationId: kind === "global" ? null : scope.id, createdAt: now(), updatedAt: now(), tools: {} };
    try {
      const stored = JSON.parse(await readFile(scope.manifestPath, "utf8"));
      if (stored && typeof stored === "object" && stored.tools && typeof stored.tools === "object") manifest = { ...manifest, ...stored };
    } catch { /* first use */ }
    for (const record of Object.values(manifest.tools)) {
      record.scope ||= kind;
      record.ownerConversationId ??= kind === "conversation" ? scope.id : null;
      record.sourceHash ||= createHash("sha256").update(String(record.pythonCode || "")).digest("hex");
    }
    this.manifests.set(scope.key, manifest);
    return { scope, manifest };
  }

  withOperation(context, kind, operation) {
    const scope = this.scope(context, kind);
    const prior = this.operationQueues.get(scope.key) || Promise.resolve();
    const next = prior.catch(() => {}).then(operation);
    this.operationQueues.set(scope.key, next);
    return next.finally(() => { if (this.operationQueues.get(scope.key) === next) this.operationQueues.delete(scope.key); });
  }

  async save(scope, manifest) {
    manifest.updatedAt = now();
    await mkdir(scope.root, { recursive: true });
    const prior = this.writeQueues.get(scope.key) || Promise.resolve();
    const write = prior.then(async () => {
      const temporary = `${scope.manifestPath}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(manifest, null, 2) + "\n", "utf8");
      await rename(temporary, scope.manifestPath);
    });
    this.writeQueues.set(scope.key, write.catch(() => {}));
    await write;
  }

  validateName(name) {
    const value = String(name || "").trim();
    if (!TOOL_NAME.test(value)) throw new Error("Tool name must start with a letter and contain only letters, numbers, underscores, or hyphens (maximum 64 characters)");
    if (this.staticToolNames.has(value)) throw new Error(`Dynamic tool name collides with built-in tool: ${value}`);
    return value;
  }

  async validateSource(sourcePath, python, context = {}) {
    if (this.sandboxManager) {
      const sandbox = await this.sandboxManager.ensure(context);
      const validationDir = path.join(sandbox.workspace, ".desktop-mcp", "tool-validation");
      const fileName = `${randomUUID()}.py`;
      const hostCopy = path.join(validationDir, fileName);
      const containerCopy = `/workspace/.desktop-mcp/tool-validation/${fileName}`;
      await mkdir(validationDir, { recursive: true });
      await writeFile(hostCopy, await readFile(sourcePath));
      try {
        const result = await this.sandboxManager.run(context, this.sandboxManager.pythonCommand(python), ["-u", "/opt/desktop-mcp/dynamic_tool_runner.py", containerCopy, "--validate"], {
          timeoutMs: 30_000,
          maxOutputChars: 1_000_000
        });
        return parseRunnerOutput(result, "Dynamic tool validation");
      } finally {
        await rm(hostCopy, { force: true }).catch(() => {});
      }
    }
    const interpreter = await resolvePython(python);
    const result = await runProcess(interpreter.command, [...interpreter.prefix, "-u", HOST_RUNNER, sourcePath, "--validate"], { timeoutMs: 30_000, maxOutputChars: 1_000_000 });
    return parseRunnerOutput(result, "Dynamic tool validation");
  }

  async create(args, context = {}, defaultScope = "conversation") {
    const kind = scopeKind(args, defaultScope);
    if (kind === "all") throw new Error("A tool must be created in conversation or global scope");
    return this.withOperation(context, kind, () => this.createUnlocked(args, context, kind));
  }

  async createUnlocked(args, context, kind) {
    const { scope, manifest } = await this.loadScope(context, kind);
    const name = this.validateName(args.name);
    const existing = manifest.tools[name];
    if (existing && !args.replace) throw new Error(`Dynamic tool already exists in ${kind} scope: ${name}`);
    const pythonCode = String(args.python_code || "");
    if (!pythonCode.trim()) throw new Error("python_code is required");
    const description = String(args.description || "").trim();
    if (!description) throw new Error("description is required");
    const inputSchema = normalizeSchema(args.input_schema);
    const timeoutMs = Math.min(86_400_000, Math.max(100, Number(args.timeout_ms ?? existing?.timeoutMs ?? 120_000)));
    const timestamp = now();
    await mkdir(scope.toolsDir, { recursive: true });
    const sourcePath = path.join(scope.toolsDir, `${name}.py`), temporary = `${sourcePath}.${randomUUID()}.tmp`;
    await writeFile(temporary, pythonCode, "utf8");
    try { await this.validateSource(temporary, args.python || existing?.python, context); await rename(temporary, sourcePath); }
    catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
    const record = {
      name, description, inputSchema, pythonCode, sourceFile: path.relative(scope.root, sourcePath), timeoutMs,
      python: String(args.python || existing?.python || "").trim() || null, scope: kind,
      ownerConversationId: kind === "conversation" ? scope.id : null,
      sourceHash: createHash("sha256").update(pythonCode).digest("hex"),
      createdAt: existing?.createdAt || timestamp, updatedAt: timestamp,
      lastUsedAt: existing?.lastUsedAt || null, invocationCount: existing?.invocationCount || 0
    };
    manifest.tools[name] = record;
    await this.save(scope, manifest);
    const change = { conversationId: kind === "global" ? "*" : scope.id, scope: kind, action: existing ? "updated" : "created", revision: manifest.updatedAt, tool: publicTool(record) };
    this.onChanged(change);
    return { created: !existing, replaced: Boolean(existing), cached: true, persistent: true, scope: kind, conversationId: scope.id, tool: publicTool(record), usage: `Call '${name}' directly after tools/list refresh, or call run_tool immediately.` };
  }

  async update(args, context = {}, defaultScope = "conversation") {
    const located = await this.locate(args.name, context, args.scope || defaultScope);
    return this.withOperation(context, located.scope.kind, () => this.createUnlocked({
      name: located.record.name, description: args.description ?? located.record.description,
      input_schema: args.input_schema ?? located.record.inputSchema, python_code: args.python_code ?? located.record.pythonCode,
      timeout_ms: args.timeout_ms ?? located.record.timeoutMs, python: args.python ?? located.record.python, replace: true
    }, context, located.scope.kind));
  }

  async delete(args, context = {}, defaultScope = "conversation") {
    const located = await this.locate(args.name, context, args.scope || defaultScope, false);
    if (!located) return { deleted: false, name: String(args.name), scope: args.scope || defaultScope };
    const { scope, manifest, record } = located;
    return this.withOperation(context, scope.kind, async () => {
      delete manifest.tools[record.name];
      await rm(path.join(scope.root, record.sourceFile), { force: true });
      await this.save(scope, manifest);
      this.onChanged({ conversationId: scope.kind === "global" ? "*" : scope.id, scope: scope.kind, action: "deleted", revision: manifest.updatedAt, tool: publicTool(record) });
      return { deleted: true, name: record.name, scope: scope.kind, conversationId: scope.id };
    });
  }

  async list(args = {}, context = {}) {
    const kind = scopeKind(args, "all");
    const sources = [];
    if (kind === "global" || kind === "all") sources.push(await this.loadScope(context, "global"));
    if (kind === "conversation" || kind === "all") sources.push(await this.loadScope(context, "conversation"));
    const map = new Map();
    for (const { manifest } of sources) for (const record of Object.values(manifest.tools)) {
      if (!map.has(record.name) || record.scope === "conversation") map.set(record.name, publicTool(record, Boolean(args.include_source)));
    }
    let tools = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    if (args.search) {
      const search = String(args.search).toLowerCase();
      tools = tools.filter((tool) => JSON.stringify(tool).toLowerCase().includes(search));
    }
    return { conversationId: conversationId(context), scope: kind, cached: true, persistent: true, revision: sources.map(({ manifest }) => manifest.updatedAt).sort().at(-1) || null, count: tools.length, tools };
  }

  async listAllStored(args = {}) {
    const includeSource = Boolean(args.include_source);
    const tools = [];
    const global = await this.loadScope({}, "global");
    for (const record of Object.values(global.manifest.tools)) tools.push(publicTool(record, includeSource));
    const conversationsRoot = path.join(this.rootDir, "conversations");
    let directories = [];
    try { directories = await readdir(conversationsRoot, { withFileTypes: true }); } catch { /* no conversations yet */ }
    for (const entry of directories) {
      if (!entry.isDirectory()) continue;
      try {
        const manifest = JSON.parse(await readFile(path.join(conversationsRoot, entry.name, "manifest.json"), "utf8"));
        for (const record of Object.values(manifest.tools || {})) {
          record.scope ||= "conversation";
          record.ownerConversationId ??= manifest.conversationId || null;
          tools.push(publicTool(record, includeSource));
        }
      } catch { /* ignore incomplete or concurrently replaced manifests */ }
    }
    let filtered = tools.sort((a, b) => `${a.scope}:${a.name}:${a.ownerConversationId || ""}`.localeCompare(`${b.scope}:${b.name}:${b.ownerConversationId || ""}`));
    if (args.search) {
      const search = String(args.search).toLowerCase();
      filtered = filtered.filter((tool) => JSON.stringify(tool).toLowerCase().includes(search));
    }
    return { scope: "stored", cached: true, persistent: true, count: filtered.length, tools: filtered };
  }

  async locate(name, context = {}, requestedScope = "all", required = true) {
    const target = this.validateName(name);
    const kind = scopeKind({ scope: requestedScope }, "all");
    const order = kind === "all" ? ["conversation", "global"] : [kind];
    for (const current of order) {
      const loaded = await this.loadScope(context, current), record = loaded.manifest.tools[target];
      if (record) return { ...loaded, record };
    }
    if (required) throw new Error(`Unknown dynamic tool: ${target}`);
    return null;
  }

  async get(args, context = {}) {
    const located = await this.locate(args.name, context, args.scope || "all");
    return { conversationId: conversationId(context), cached: true, persistent: true, scope: located.scope.kind, tool: publicTool(located.record, true), analysis: sourceAnalysis(located.record.pythonCode) };
  }

  async parse(args, context = {}) {
    const result = await this.get(args, context);
    return { ...result, source: result.tool.pythonCode, analysis: sourceAnalysis(result.tool.pythonCode) };
  }

  async has(name, context = {}) { return Boolean(await this.locate(name, context, "all", false)); }

  async execute(name, args = {}, context = {}) {
    const located = await this.locate(name, context, context.dynamicToolScope || "all");
    const { scope, manifest, record } = located;
    const invocationId = randomUUID(), startedAt = Date.now();
    if (this.sandboxManager) {
      const sandbox = await this.sandboxManager.ensure(context);
      const runtimeRoot = path.join(sandbox.workspace, ".desktop-mcp", "dynamic-tools", record.scope, record.name);
      const sourcePath = path.join(runtimeRoot, "tool.py"), statePath = path.join(runtimeRoot, "state.json");
      await mkdir(runtimeRoot, { recursive: true });
      await writeFile(sourcePath, record.pythonCode, "utf8");
      const payload = { arguments: args && typeof args === "object" && !Array.isArray(args) ? args : {}, context: {
        conversation_id: conversationId(context), instance_id: String(context.instanceId || "default-instance"), tool_name: record.name,
        tool_scope: record.scope, invocation_id: invocationId, cache_dir: `/workspace/.desktop-mcp/dynamic-tools/${record.scope}/${record.name}`,
        state_path: `/workspace/.desktop-mcp/dynamic-tools/${record.scope}/${record.name}/state.json`, source_path: `/workspace/.desktop-mcp/dynamic-tools/${record.scope}/${record.name}/tool.py`
      } };
      let protocolBuffer = "";
      const result = await this.sandboxManager.run(context, this.sandboxManager.pythonCommand(record.python), ["-u", "/opt/desktop-mcp/dynamic_tool_runner.py", payload.context.source_path], {
        cwd: payload.context.cache_dir, stdin: JSON.stringify(payload), timeoutMs: record.timeoutMs, maxOutputChars: 10_000_000, signal: context.signal,
        onStdout: (chunk) => {
          protocolBuffer += String(chunk); const lines = protocolBuffer.split(/\r?\n/); protocolBuffer = lines.pop() || "";
          for (const line of lines) { if (!line.trim()) continue; try { const message = JSON.parse(line); if (message?.type === "stream") context.onStream?.(message.stream || "content", String(message.data || ""), { dynamicTool: record.name, scope: record.scope }); } catch { /* final parser */ } }
        },
        onStderr: (chunk) => context.onStream?.("stderr", String(chunk), { dynamicTool: record.name, protocol: true })
      });
      const output = parseRunnerOutput(result, `Dynamic tool ${record.name}`);
      record.lastUsedAt = now(); record.invocationCount = Number(record.invocationCount || 0) + 1; await this.save(scope, manifest);
      const runtime = { name: record.name, scope: record.scope, conversationId: conversationId(context), instanceId: String(context.instanceId || "default-instance"), invocationId, durationMs: Date.now() - startedAt, stdout: output.stdout || "", stderr: output.stderr || "", cacheDir: payload.context.cache_dir, statePath: payload.context.state_path, sandbox: result.sandbox };
      return output.result && typeof output.result === "object" && !Array.isArray(output.result) ? { ...output.result, _dynamicTool: runtime } : { result: output.result, _dynamicTool: runtime };
    }
    const interpreter = await resolvePython(record.python), sourcePath = path.join(scope.root, record.sourceFile), cacheDir = path.join(scope.root, "state", record.name);
    await mkdir(cacheDir, { recursive: true });
    const payload = { arguments: args || {}, context: { conversation_id: conversationId(context), tool_name: record.name, invocation_id: invocationId, cache_dir: cacheDir, state_path: path.join(cacheDir, "state.json"), source_path: sourcePath } };
    let protocolBuffer = "";
    const result = await runProcess(interpreter.command, [...interpreter.prefix, "-u", HOST_RUNNER, sourcePath], {
      stdin: JSON.stringify(payload), timeoutMs: record.timeoutMs, cwd: cacheDir, signal: context.signal,
      onStdout: (chunk) => {
        protocolBuffer += String(chunk);
        const lines = protocolBuffer.split(/\r?\n/);
        protocolBuffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const message = JSON.parse(line);
            if (message?.type === "stream") context.onStream?.(message.stream || "content", String(message.data || ""), { dynamicTool: record.name, scope: record.scope });
          } catch { /* final parser reports malformed protocol */ }
        }
      },
      onStderr: (chunk) => context.onStream?.("stderr", String(chunk), { dynamicTool: record.name, protocol: true })
    });
    const output = parseRunnerOutput(result, `Dynamic tool ${record.name}`);
    record.lastUsedAt = now();
    record.invocationCount = Number(record.invocationCount || 0) + 1;
    await this.save(scope, manifest);
    const runtime = { name: record.name, scope: record.scope, conversationId: conversationId(context), invocationId, durationMs: Date.now() - startedAt, stdout: output.stdout || "", stderr: output.stderr || "", cacheDir, statePath: payload.context.state_path };
    return output.result && typeof output.result === "object" && !Array.isArray(output.result)
      ? { ...output.result, _dynamicTool: runtime }
      : { result: output.result, _dynamicTool: runtime };
  }

  async call(args, context = {}) { return this.execute(String(args.name || ""), args.arguments || {}, { ...context, dynamicToolScope: args.scope || "all" }); }

  async clear(args = {}, context = {}) {
    const kind = scopeKind(args, "conversation");
    if (kind === "all") {
      const conversation = await this.clear({ ...args, scope: "conversation" }, context);
      const global = await this.clear({ ...args, scope: "global" }, context);
      return { cleared: true, scope: "all", removedTools: conversation.removedTools + global.removedTools };
    }
    return this.withOperation(context, kind, async () => {
      const scope = this.scope(context, kind), prior = await this.list({ scope: kind }, context);
      this.manifests.delete(scope.key); this.writeQueues.delete(scope.key); await rm(scope.root, { recursive: true, force: true });
      const revision = now(); this.onChanged({ conversationId: kind === "global" ? "*" : scope.id, scope: kind, action: "cleared", revision, count: prior.count });
      return { cleared: true, scope: kind, conversationId: scope.id, removedTools: prior.count };
    });
  }

  async custom(args = {}, context = {}) {
    const action = String(args.action || "list").toLowerCase();
    switch (action) {
      case "list": case "catalog": return this.list(args, context);
      case "get": return this.get(args, context);
      case "parse": case "inspect": return this.parse(args, context);
      case "create": return this.create(args, context, args.scope || "global");
      case "update": return this.update(args, context, args.scope || "all");
      case "delete": return this.delete(args, context, args.scope || "all");
      case "call": case "run": return this.call(args, context);
      case "clear": return this.clear(args, context);
      default: throw new Error(`Unsupported custom_tool action: ${action}`);
    }
  }
}
