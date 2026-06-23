import assert from "node:assert/strict";
import test from "node:test";
import { ToolExecutor } from "../core/tool-executor.mjs";

function executor() {
  const dynamicCalls = [];
  const dynamicTools = {
    async has() { return false; },
    async list() { return { conversationId: "c", scope: "all", cached: true, persistent: true, revision: null, count: 0, tools: [] }; },
    async call(args) { dynamicCalls.push(args); return { dynamic: true, args }; },
    async custom(args) { return { delegated: true, args }; },
    async get() { throw new Error("dynamic get should not be used for built-ins"); },
    async parse() { throw new Error("dynamic parse should not be used for built-ins"); }
  };
  const toolExecutor = new ToolExecutor({
    fileSystem: null,
    processes: { stopAll: async () => {} },
    python: { stopAll: async () => {} },
    desktop: null,
    system: null,
    browser: { state: async () => ({ title: "Built-in browser", url: "https://example.test/" }) },
    dynamicTools
  });
  return { toolExecutor, dynamicCalls };
}

test("toolbox catalog exposes built-in browser aliases as a fallback surface", async () => {
  const { toolExecutor } = executor();
  const catalog = await toolExecutor.execute("toolbox", { action: "catalog", scope: "all", search: "web_go" }, { conversationId: "c" });
  assert.equal(catalog.builtInCount, 1);
  assert.equal(catalog.dynamicToolCount, 0);
  assert.equal(catalog.tools[0].name, "web_go");
  assert.equal(catalog.tools[0].targetName, "browser_navigate");
  assert.equal(catalog.tools[0].scope, "built_in");
  assert.match(catalog.usage, /toolbox|custom_tool/);
});

test("toolbox run can invoke built-in browser aliases instead of colliding with dynamic names", async () => {
  const { toolExecutor, dynamicCalls } = executor();
  const result = await toolExecutor.execute("toolbox", { action: "run", name: "web_state", arguments: {} }, { conversationId: "c" });
  assert.equal(result.routed, true);
  assert.equal(result.scope, "built_in");
  assert.equal(result.name, "web_state");
  assert.equal(result.targetName, "browser_get_state");
  assert.deepEqual(result.result, { title: "Built-in browser", url: "https://example.test/" });
  assert.deepEqual(dynamicCalls, []);
});

test("global_tool_run can invoke aliases when the chat UI has not refreshed direct tools", async () => {
  const { toolExecutor } = executor();
  const result = await toolExecutor.execute("global_tool_run", { name: "web_state", arguments: {} }, { conversationId: "c" });
  assert.equal(result.scope, "built_in");
  assert.equal(result.result.title, "Built-in browser");
});
