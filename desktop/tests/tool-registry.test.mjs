import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DESKTOP_TOOLS, DESKTOP_TOOL_NAMES } from "../core/tool-definitions.mjs";

const expected = [
  "python_execute", "python_session_start", "python_session_execute", "python_session_stop", "python_pip",
  "shell_execute", "process_start", "process_read", "process_write", "process_kill",
  "fs_read_text", "fs_write_text", "fs_glob", "fs_delete",
  "desktop_screenshot", "desktop_click", "desktop_type_text", "window_list",
  "clipboard_read", "clipboard_write", "browser_send_cdp", "browser_execute_javascript",
  "tool_create", "tool_update", "tool_delete", "tool_list_created", "tool_get_created", "tool_call_created", "tool_clear_conversation_cache", "custom_tool",
  "create_tool", "list_tools", "get_tool", "parse_tool", "run_tool", "delete_tool", "sandbox_status", "sandbox_list", "sandbox_remove"
];

test("desktop registry exposes isolated generic execution primitives", () => {
  assert.equal(DESKTOP_TOOLS.length, 73);
  assert.equal(DESKTOP_TOOL_NAMES.size, DESKTOP_TOOLS.length);
  for (const name of expected) assert.ok(DESKTOP_TOOL_NAMES.has(name), `missing ${name}`);
  for (const tool of DESKTOP_TOOLS) {
    assert.equal(tool.type, "function");
    assert.equal(tool.function.parameters.type, "object");
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});


test("every published desktop tool has an executor branch", async () => {
  const source = await readFile(new URL("../core/tool-executor.mjs", import.meta.url), "utf8");
  const implemented = new Set([...source.matchAll(/case \"([^\"]+)\":/g)].map((match) => match[1]));
  for (const name of DESKTOP_TOOL_NAMES) assert.ok(implemented.has(name), `missing executor for ${name}`);
  assert.equal(implemented.size, DESKTOP_TOOL_NAMES.size);
});
