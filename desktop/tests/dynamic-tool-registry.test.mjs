import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DynamicToolRegistry } from "../core/dynamic-tool-registry.mjs";
import { PythonManager } from "../core/python-manager.mjs";
import { ToolExecutor } from "../core/tool-executor.mjs";

const COUNTER_SOURCE = `
import json
from pathlib import Path

def main(args, context):
    state_path = Path(context["state_path"])
    state = {"count": 0}
    if state_path.exists():
        state = json.loads(state_path.read_text(encoding="utf-8"))
    state["count"] += int(args.get("step", 1))
    state_path.write_text(json.dumps(state), encoding="utf-8")
    print(f"counter={state['count']}")
    return {"count": state["count"], "conversation": context["conversation_id"]}
`;

const fakeDynamicCounters = new Map();
function fakeDynamicSandbox(root) {
  return {
    async ensure() { return { workspace: root }; },
    pythonCommand() { return "python"; },
    async run(context, command, args, options = {}) {
      if (args.includes("--validate")) return { exitCode: 0, stdout: JSON.stringify({ ok: true, entrypoint: "main" }) + "\n", stderr: "", sandbox: { fake: true } };
      const payload = JSON.parse(String(options.stdin || "{}"));
      const key = `${payload.context.conversation_id}:${payload.context.tool_scope}:${payload.context.tool_name}`;
      const count = (fakeDynamicCounters.get(key) || 0) + Number(payload.arguments.step || 1);
      fakeDynamicCounters.set(key, count);
      const stream = { type: "stream", stream: "stdout", data: `counter=${count}\n` };
      options.onStdout?.(JSON.stringify(stream) + "\n");
      return {
        exitCode: 0,
        stdout: JSON.stringify(stream) + "\n" + JSON.stringify({ ok: true, result: { count, conversation: payload.context.conversation_id }, stdout: stream.data, stderr: "" }) + "\n",
        stderr: "",
        sandbox: { fake: true }
      };
    }
  };
}

test("model-created Python tools are conversation-scoped, executable, stateful, and cached", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-tools-"));
  const registry = new DynamicToolRegistry({
    rootDir: root,
    pythonManager: new PythonManager(),
    sandboxManager: fakeDynamicSandbox(root),
    staticToolNames: new Set(["python_execute"])
  });
  const context = { conversationId: "conversation-a" };
  try {
    const created = await registry.create({
      name: "increment_counter",
      description: "Increment a conversation-local counter.",
      input_schema: {
        type: "object",
        properties: { step: { type: "integer" } },
        required: [],
        additionalProperties: false
      },
      python_code: COUNTER_SOURCE
    }, context);
    assert.equal(created.created, true);
    assert.equal(created.tool.name, "increment_counter");

    const executor = new ToolExecutor({
      fileSystem: null,
      processes: { stopAll: async () => {} },
      python: { stopAll: async () => {} },
      desktop: null,
      system: null,
      browser: null,
      dynamicTools: registry
    });
    const streamed = [];
    const first = await executor.execute("increment_counter", { step: 2 }, {
      ...context,
      onStream: (stream, chunk) => streamed.push({ stream, chunk })
    });
    const second = await registry.call({ name: "increment_counter", arguments: { step: 3 } }, context);
    assert.equal(first.count, 2);
    assert.match(streamed.map((entry) => entry.chunk).join(""), /counter=2/);
    assert.ok(streamed.every((entry) => entry.stream === "stdout"));
    assert.equal(second.count, 5);
    assert.match(second._dynamicTool.stdout, /counter=5/);

    const listed = await registry.custom({ action: "list" }, context);
    assert.equal(listed.count, 1);
    assert.equal(listed.tools[0].invocationCount, 2);
    assert.equal(await registry.has("increment_counter", { conversationId: "conversation-b" }), false);

    const reloaded = new DynamicToolRegistry({ rootDir: root, pythonManager: new PythonManager(), sandboxManager: fakeDynamicSandbox(root), staticToolNames: new Set() });
    assert.equal(await reloaded.has("increment_counter", context), true);
    const third = await reloaded.execute("increment_counter", { step: 1 }, context);
    assert.equal(third.count, 6);

    const details = await reloaded.get({ name: "increment_counter" }, context);
    assert.match(details.tool.pythonCode, /def main/);
    const deleted = await reloaded.delete({ name: "increment_counter" }, context);
    assert.equal(deleted.deleted, true);
    assert.equal((await reloaded.list({}, context)).count, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("dynamic tool validation rejects missing main and built-in name collisions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-tools-invalid-"));
  const registry = new DynamicToolRegistry({ rootDir: root, pythonManager: new PythonManager(), staticToolNames: new Set(["python_execute"]) });
  registry.validateSource = async (sourcePath) => {
    const { readFile } = await import("node:fs/promises");
    const pythonCode = await readFile(sourcePath, "utf8");
    if (!/def\s+main\s*\(/.test(pythonCode)) throw new Error("Generated tool must define a main function");
    return { ok: true };
  };
  try {
    await assert.rejects(() => registry.create({
      name: "python_execute",
      description: "collision",
      input_schema: { type: "object" },
      python_code: "def main(args): return args"
    }, { conversationId: "x" }), /collides/);
    await assert.rejects(() => registry.create({
      name: "missing_main",
      description: "invalid",
      input_schema: { type: "object" },
      python_code: "VALUE = 1"
    }, { conversationId: "x" }), /main function/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("concurrent model-created tool mutations preserve every tool in one conversation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-tools-concurrent-"));
  const registry = new DynamicToolRegistry({ rootDir: root, pythonManager: new PythonManager(), staticToolNames: new Set() });
  registry.validateSource = async () => ({ ok: true });
  const context = { conversationId: "shared-conversation" };
  const source = "def main(args, context):\n    return {'name': context['tool_name']}\n";
  try {
    await Promise.all([
      registry.create({ name: "model_a_tool", description: "Created by model A", input_schema: { type: "object" }, python_code: source }, context),
      registry.create({ name: "model_b_tool", description: "Created by model B", input_schema: { type: "object" }, python_code: source }, context)
    ]);
    const catalog = await registry.list({}, context);
    assert.deepEqual(catalog.tools.map((tool) => tool.name), ["model_a_tool", "model_b_tool"]);

    const reloaded = new DynamicToolRegistry({ rootDir: root, pythonManager: new PythonManager(), staticToolNames: new Set() });
    assert.deepEqual((await reloaded.list({}, context)).tools.map((tool) => tool.name), ["model_a_tool", "model_b_tool"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("global tools persist across conversations, can be parsed, and are shadowed locally", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-tools-global-"));
  const changes = [];
  const registry = new DynamicToolRegistry({
    rootDir: root,
    pythonManager: new PythonManager(),
    staticToolNames: new Set(),
    onChanged: (change) => changes.push(change)
  });
  registry.validateSource = async () => ({ ok: true });
  const source = `
import math

class Helper:
    pass

def main(args, context):
    return {"source": "global", "value": math.ceil(args.get("value", 0))}
`;
  try {
    await registry.create({
      name: "shared_math",
      description: "Globally reusable math helper.",
      scope: "global",
      input_schema: { type: "object", properties: { value: { type: "number" } }, additionalProperties: false },
      python_code: source
    }, { conversationId: "conversation-a", instanceId: "model-a" });

    assert.equal(changes[0].conversationId, "*");
    const fromOtherConversation = await registry.list({ scope: "all" }, { conversationId: "conversation-b", instanceId: "model-b" });
    assert.equal(fromOtherConversation.count, 1);
    assert.equal(fromOtherConversation.tools[0].scope, "global");

    const parsed = await registry.parse({ name: "shared_math", scope: "global" }, { conversationId: "conversation-b" });
    assert.equal(parsed.analysis.hasMain, true);
    assert.ok(parsed.analysis.imports.some((item) => item.module === "math"));
    assert.ok(parsed.analysis.classes.some((item) => item.name === "Helper"));
    assert.match(parsed.source, /Globally reusable|def main/);

    await registry.create({
      name: "shared_math",
      description: "Conversation override.",
      scope: "conversation",
      input_schema: { type: "object", properties: {}, additionalProperties: false },
      python_code: "def main(args, context):\n    return {'source': 'conversation'}\n"
    }, { conversationId: "conversation-b", instanceId: "model-b" });
    const shadowed = await registry.list({ scope: "all", include_source: true }, { conversationId: "conversation-b" });
    assert.equal(shadowed.count, 1);
    assert.equal(shadowed.tools[0].scope, "conversation");
    assert.match(shadowed.tools[0].pythonCode, /conversation/);

    const storedForControlPanel = await registry.listAllStored({ include_source: false });
    assert.equal(storedForControlPanel.count, 2);
    assert.deepEqual(new Set(storedForControlPanel.tools.map((tool) => tool.scope)), new Set(["global", "conversation"]));
    assert.equal(storedForControlPanel.tools.find((tool) => tool.scope === "conversation").ownerConversationId, "conversation-b");

    const reloaded = new DynamicToolRegistry({ rootDir: root, pythonManager: new PythonManager(), staticToolNames: new Set() });
    assert.equal((await reloaded.get({ name: "shared_math", scope: "global" }, { conversationId: "conversation-c" })).tool.scope, "global");
    assert.equal((await reloaded.get({ name: "shared_math", scope: "all" }, { conversationId: "conversation-b" })).tool.scope, "conversation");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
