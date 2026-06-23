import { DESKTOP_TOOLS, DESKTOP_TOOL_NAMES } from "./tool-definitions.mjs";
import { TOOL_ALIASES, resolveToolAlias, publicAliasFor } from "./tool-aliases.mjs";

export class ToolExecutor {
  constructor({ fileSystem, processes, python, desktop, system, browser, dynamicTools, sandbox = null, onActivity = () => {} }) {
    this.fileSystem = fileSystem;
    this.processes = processes;
    this.python = python;
    this.desktop = desktop;
    this.system = system;
    this.browser = browser;
    this.dynamicTools = dynamicTools;
    this.sandbox = sandbox;
    this.onActivity = onActivity;
    this.builtInTools = new Map(DESKTOP_TOOLS.map((tool) => [tool.function.name, tool]));
  }

  async execute(name, args = {}, context = {}) {
    const originalName = String(name || "").trim();
    const resolvedName = resolveToolAlias(originalName);
    const builtIn = DESKTOP_TOOL_NAMES.has(resolvedName);
    if (!builtIn && !(await this.dynamicTools?.has(originalName, context)) && !(await this.dynamicTools?.has(resolvedName, context))) throw new Error(`Unknown desktop tool: ${originalName}`);
    name = builtIn ? resolvedName : originalName;
    const startedAt = Date.now();
    this.onActivity({ kind: "tool", name, arguments: args, conversationId: context.conversationId, instanceId: context.instanceId, taskId: context.taskId, at: new Date().toISOString() });
    try {
      const result = builtIn ? await this.dispatch(name, args, context) : await this.dynamicTools.execute(name, args, context);
      this.onActivity({ kind: "result", name, durationMs: Date.now() - startedAt, conversationId: context.conversationId, instanceId: context.instanceId, taskId: context.taskId, at: new Date().toISOString() });
      return result;
    } catch (error) {
      this.onActivity({ kind: "error", name, durationMs: Date.now() - startedAt, error: serializeError(error), conversationId: context.conversationId, instanceId: context.instanceId, taskId: context.taskId, at: new Date().toISOString() });
      throw error;
    }
  }

  dispatch(name, args, context = {}) {
    const isolated = this.sandbox;
    switch (name) {
      case "system_info": return isolated ? isolated.systemInfo(context) : this.system.info();
      case "list_environment": return isolated ? isolated.environment("list", args, context) : this.system.listEnvironment(args);
      case "get_environment_variable": return isolated ? isolated.environment("get", args, context) : this.system.getEnvironment(args);
      case "set_environment_variable": return isolated ? isolated.environment("set", args, context) : this.system.setEnvironment(args);
      case "open_path": return isolated ? isolated.desktop("open_path", args, context) : this.system.openPath(args);
      case "open_url": return isolated ? isolated.desktop("open_url", args, context) : this.system.openUrl(args);
      case "show_notification": return isolated ? isolated.desktop("notify", args, context) : this.system.notify(args);

      case "fs_stat": return isolated ? isolated.fs("stat", args, context) : this.fileSystem.stat(args);
      case "fs_list": return isolated ? isolated.fs("list", args, context) : this.fileSystem.list(args);
      case "fs_glob": return isolated ? isolated.fs("glob", args, context) : this.fileSystem.glob(args);
      case "fs_read_text": return isolated ? isolated.fs("read_text", args, context) : this.fileSystem.readText(args);
      case "fs_read_binary": return isolated ? isolated.fs("read_binary", args, context) : this.fileSystem.readBinary(args);
      case "fs_write_text": return isolated ? isolated.fs("write_text", args, context) : this.fileSystem.writeText(args);
      case "fs_write_binary": return isolated ? isolated.fs("write_binary", args, context) : this.fileSystem.writeBinary(args);
      case "fs_mkdir": return isolated ? isolated.fs("mkdir", args, context) : this.fileSystem.mkdir(args);
      case "fs_copy": return isolated ? isolated.fs("copy", args, context) : this.fileSystem.copy(args);
      case "fs_move": return isolated ? isolated.fs("move", args, context) : this.fileSystem.move(args);
      case "fs_delete": return isolated ? isolated.fs("delete", args, context) : this.fileSystem.delete(args);
      case "fs_hash": return isolated ? isolated.fs("hash", args, context) : this.fileSystem.hash(args);

      case "shell_execute": return isolated ? isolated.shell(args, context) : this.processes.executeShell(args, context);
      case "process_start": return isolated ? isolated.startProcess(args, context) : this.processes.start(args, context);
      case "process_read": return isolated ? isolated.readProcess(args, context) : this.processes.read(args);
      case "process_write": return isolated ? isolated.writeProcess(args, context) : this.processes.write(args);
      case "process_kill": return isolated ? isolated.killProcess(args, context) : this.processes.kill(args);
      case "process_list": return isolated ? isolated.listProcesses(context) : this.processes.list();

      case "python_info": return isolated ? isolated.pythonInfo(args, context) : this.python.info(args);
      case "python_execute": return isolated ? isolated.pythonExecute(args, context) : this.python.execute(args, context);
      case "python_session_start": return isolated ? isolated.startPythonSession(args, context) : this.python.startSession(args, context);
      case "python_session_execute": return isolated ? isolated.executePythonSession(args, context) : this.python.executeSession(args, context);
      case "python_session_stop": return isolated ? isolated.stopPythonSession(args, context) : this.python.stopSession(args);
      case "python_create_venv": return isolated ? isolated.pythonCreateVenv(args, context) : this.python.createVenv(args, context);
      case "python_pip": return isolated ? isolated.pythonPip(args, context) : this.python.pip(args, context);

      case "tool_create": return this.dynamicTools.create({ ...args, scope: args.scope || "conversation" }, context, "conversation");
      case "tool_update": return this.dynamicTools.update(args, context, "all");
      case "tool_delete": return this.dynamicTools.delete(args, context, "all");
      case "tool_list_created": return this.dynamicTools.list({ ...args, scope: args.scope || "all" }, context);
      case "tool_get_created": return this.dynamicTools.get(args, context);
      case "tool_call_created": return this.dynamicTools.call(args, context);
      case "tool_clear_conversation_cache": return this.dynamicTools.clear({ ...args, scope: "conversation" }, context);
      case "custom_tool": return this.customTool(args, context);
      case "create_tool": return this.dynamicTools.create({ ...args, scope: args.scope || "global" }, context, "global");
      case "list_tools": return this.dynamicTools.list({ ...args, scope: args.scope || "all" }, context);
      case "get_tool": return this.dynamicTools.get({ ...args, scope: args.scope || "all" }, context);
      case "parse_tool": return this.dynamicTools.parse({ ...args, scope: args.scope || "all" }, context);
      case "run_tool": return this.runAnyTool(args, context);
      case "delete_tool": return this.dynamicTools.delete({ ...args, scope: args.scope || "all" }, context, "all");

      case "sandbox_status": return isolated ? isolated.ensure(context).then((value) => isolated.publicSandbox(value)) : { isolated: false };
      case "sandbox_list": return isolated ? isolated.listSandboxes() : { count: 0, sandboxes: [] };
      case "sandbox_remove": return isolated ? isolated.removeSandbox(args, context) : { removed: false };

      case "desktop_get_screens": return isolated ? isolated.desktop("screens", args, context) : this.desktop.getScreens();
      case "desktop_screenshot": return isolated ? isolated.desktop("screenshot", args, context) : this.desktop.screenshot(args);
      case "desktop_get_cursor": return isolated ? isolated.desktop("cursor", args, context) : this.desktop.getCursor();
      case "desktop_move_mouse": return isolated ? isolated.desktop("move_mouse", args, context) : this.desktop.native("move_mouse", args);
      case "desktop_click": return isolated ? isolated.desktop("click", args, context) : this.desktop.native("click", args);
      case "desktop_drag": return isolated ? isolated.desktop("drag", args, context) : this.desktop.native("drag", args);
      case "desktop_type_text": return isolated ? isolated.desktop("type_text", args, context) : this.desktop.native("type_text", args);
      case "desktop_press_key": return isolated ? isolated.desktop("press_key", args, context) : this.desktop.native("press_key", args);
      case "desktop_hotkey": return isolated ? isolated.desktop("hotkey", args, context) : this.desktop.native("hotkey", args);
      case "clipboard_read": return isolated ? isolated.desktop("clipboard_read", args, context) : this.desktop.readClipboard();
      case "clipboard_write": return isolated ? isolated.desktop("clipboard_write", args, context) : this.desktop.writeClipboard(args);
      case "window_list": return isolated ? isolated.desktop("list_windows", args, context) : this.desktop.native("list_windows", args);
      case "window_focus": return isolated ? isolated.desktop("focus_window", args, context) : this.desktop.native("focus_window", args);
      case "window_action": return isolated ? isolated.desktop("window_action", args, context) : this.desktop.native("window_action", args);

      case "browser_get_state": return isolated ? isolated.browserState(context) : this.browser.state();
      case "browser_navigate": return isolated ? isolated.browserNavigate(args, context) : this.browser.navigate(args);
      case "browser_back": return isolated ? isolated.browserBack(context) : this.browser.back();
      case "browser_forward": return isolated ? isolated.browserForward(context) : this.browser.forward();
      case "browser_reload": return isolated ? isolated.browserReload(args, context) : this.browser.reload(args);
      case "browser_execute_javascript": return isolated ? isolated.browserExecute(args, context) : this.browser.executeJavaScript(args);
      case "browser_screenshot": return isolated ? isolated.browserScreenshot(args, context) : this.browser.screenshot(args);
      case "browser_send_cdp": return isolated ? isolated.cdp(context, String(args.method || ""), args.params || {}) : this.browser.sendCdp(args);
      case "browser_set_zoom": return isolated ? isolated.browserZoom(args, context) : this.browser.setZoom(args);
      case "browser_close": return isolated ? isolated.closeBrowser(context, args) : { closed: false, unsupported: true };
      default: throw new Error(`No executor is registered for desktop tool: ${name}`);
    }
  }

  builtInCatalog(args = {}) {
    const includeSelf = args.include_self !== false;
    const scope = String(args.scope || "all").toLowerCase();
    let tools = Object.entries(TOOL_ALIASES).map(([alias, target]) => {
      const tool = this.builtInTools.get(target);
      if (!tool) return null;
      return {
        name: alias,
        targetName: target,
        description: tool.function.description,
        inputSchema: tool.function.parameters,
        scope: "built_in",
        builtIn: true,
        alias: true,
        async: !["desktop_connection_status", "task_status", "task_read", "task_result", "task_cancel", "task_list"].includes(target),
        usage: `Call directly as ${alias}, or call toolbox/global_tool_run with name=${alias} and arguments={...}.`
      };
    }).filter(Boolean);
    if (includeSelf && !tools.some((tool) => tool.name === "toolbox")) {
      const tool = this.builtInTools.get("custom_tool");
      if (tool) tools.push({ name: "toolbox", targetName: "custom_tool", description: tool.function.description, inputSchema: tool.function.parameters, scope: "built_in", builtIn: true, alias: true, async: true, usage: "Call toolbox action=run with an alias or created-tool name." });
    }
    if (args.search) {
      const search = String(args.search).toLowerCase();
      tools = tools.filter((tool) => JSON.stringify(tool).toLowerCase().includes(search));
    }
    if (scope !== "all" && scope !== "built_in") tools = [];
    return tools.sort((a, b) => a.name.localeCompare(b.name));
  }

  builtInDetails(name) {
    const requestedName = String(name || "").trim();
    const resolvedName = resolveToolAlias(requestedName);
    const tool = this.builtInTools.get(resolvedName);
    if (!tool) return null;
    const aliasName = publicAliasFor(resolvedName);
    return {
      conversationId: null,
      cached: false,
      persistent: false,
      scope: "built_in",
      tool: {
        name: aliasName,
        targetName: tool.function.name,
        description: tool.function.description,
        inputSchema: tool.function.parameters,
        scope: "built_in",
        builtIn: true,
        async: !["desktop_connection_status", "task_status", "task_read", "task_result", "task_cancel", "task_list"].includes(tool.function.name)
      },
      analysis: {
        builtIn: true,
        entrypoint: "desktop/core/tool-executor.mjs dispatch()",
        directCall: aliasName,
        targetCall: tool.function.name,
        fallbackCall: { tool: "toolbox", arguments: { action: "run", name: aliasName, arguments: {} } }
      }
    };
  }

  async runAnyTool(args = {}, context = {}) {
    const requestedName = String(args.name || "").trim();
    const name = resolveToolAlias(requestedName);
    if (!name) throw new Error("global_tool_run requires a target tool name");
    const callArgs = args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments) ? args.arguments : {};
    if (DESKTOP_TOOL_NAMES.has(name)) {
      if (["run_tool", "custom_tool"].includes(name)) throw new Error(`Refusing recursive ${publicAliasFor(name)} call through global_tool_run; call that tool directly instead.`);
      const result = await this.dispatch(name, callArgs, { ...context, routedBy: "global_tool_run", routedTool: name, requestedTool: requestedName });
      return { routed: true, scope: "built_in", name: publicAliasFor(name), targetName: name, arguments: callArgs, result };
    }
    return this.dynamicTools.call({ ...args, name: requestedName, arguments: callArgs, scope: args.scope || "all" }, context);
  }

  async customTool(args = {}, context = {}) {
    const action = String(args.action || "list").toLowerCase();
    const name = String(args.name || "").trim();
    const resolvedName = resolveToolAlias(name);
    const includeBuiltIns = args.include_builtins !== false;
    if (["list", "catalog"].includes(action)) {
      const dynamic = String(args.scope || "all").toLowerCase() === "built_in"
        ? { conversationId: context.conversationId || null, scope: "built_in", cached: true, persistent: true, revision: null, count: 0, tools: [] }
        : await this.dynamicTools.list(args, context);
      const builtIns = includeBuiltIns ? this.builtInCatalog(args) : [];
      const tools = [...builtIns, ...(dynamic.tools || [])];
      return {
        ...dynamic,
        scope: args.scope || "all",
        count: tools.length,
        builtInCount: builtIns.length,
        dynamicToolCount: dynamic.count || 0,
        tools,
        usage: "Use custom_tool action=run with name=<tool_name> and arguments={...} to invoke either a built-in desktop/browser tool or a persistent Python tool when the chat UI has not refreshed its direct tool list."
      };
    }
    if (["call", "run"].includes(action)) return this.runAnyTool(args, context);
    if (["get", "parse", "inspect"].includes(action)) {
      const builtIn = this.builtInDetails(resolvedName || name);
      if (builtIn) return builtIn;
      return action === "get" ? this.dynamicTools.get(args, context) : this.dynamicTools.parse(args, context);
    }
    return this.dynamicTools.custom(args, context);
  }

  async shutdown() {
    await Promise.allSettled([this.processes?.stopAll?.(), this.python?.stopAll?.(), this.sandbox?.stopAll?.()]);
  }
}

export function serializeError(error) {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack };
  return { name: "Error", message: String(error) };
}

export function safeWireResult(value, maxChars = 1_500_000) {
  const imageDataUrl = value && typeof value === "object" ? value.__imageDataUrl : null;
  let clean = value;
  if (imageDataUrl && value && typeof value === "object") {
    const { __imageDataUrl, ...rest } = value;
    clean = rest;
  }
  let json;
  try {
    json = JSON.stringify(clean, (_key, item) => {
      if (typeof item === "bigint") return item.toString();
      if (Buffer.isBuffer(item)) return { base64: item.toString("base64") };
      if (item instanceof ArrayBuffer) return { base64: Buffer.from(item).toString("base64") };
      return item;
    });
  } catch (error) {
    clean = { serializationError: error.message, preview: String(value) };
    json = JSON.stringify(clean);
  }
  if (json.length > maxChars) clean = { truncated: true, originalCharacters: json.length, preview: json.slice(0, maxChars) };
  if (imageDataUrl && clean && typeof clean === "object") clean.__imageDataUrl = imageDataUrl;
  return clean;
}
