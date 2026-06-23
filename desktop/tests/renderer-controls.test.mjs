import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const html = await readFile("desktop/renderer/index.html", "utf8");
const renderer = await readFile("desktop/renderer/renderer.js", "utf8");
const styles = await readFile("desktop/renderer/styles.css", "utf8");

function idsWithPrefix(tag) {
  const ids = [];
  const re = new RegExp(`<${tag}[^>]*\\sid=["']([^"']+)["']`, "gi");
  let match;
  while ((match = re.exec(html))) ids.push(match[1]);
  return ids;
}

test("all static control panel buttons are wired to actions", () => {
  const buttons = idsWithPrefix("button").filter((id) => !["settings-toggle"].includes(id));
  const expected = new Set([
    "connect-button", "disconnect-button", "refresh-calls", "clear-audit", "refresh-tools",
    "refresh-sandboxes", "run-self-test", "clear-activity", "browser-back", "browser-forward",
    "browser-reload", "save-settings", "copy-detail"
  ]);
  assert.deepEqual(new Set(buttons), expected);
  for (const id of expected) {
    assert.match(renderer, new RegExp(`\\$\\("#${id}"\\)\\.addEventListener`), `${id} is not wired`);
  }
  assert.match(renderer, /\$\("#settings-toggle"\)\.addEventListener\("click"/);
});

test("browser bootstrap selector is valid and cannot hit null textContent", () => {
  assert.match(html, /id="browser-status"/);
  assert.doesNotMatch(renderer, /\$\("browser-status"\)/);
  assert.match(renderer, /setBrowserStatus\("Hidden browser ready on demand"/);
});

test("workspace remove button deletes the selected key and refreshes the grid", () => {
  assert.match(renderer, /const name = sandboxName\(box\), key = sandboxKey\(box\);/);
  assert.match(renderer, /api\.removeSandbox\(\{ key, name, conversation_id: box\.conversationId, instance_id: box\.instanceId, delete_workspace: true \}\)/);
  assert.match(renderer, /await refreshSandboxes\(\); renderActivities\(\);/);
});

test("disconnect button uses the explicit disconnect flow", () => {
  assert.match(renderer, /async function disconnect/);
  assert.match(renderer, /renderBridge\(result\)/);
  assert.match(renderer, /\$\("#disconnect-button"\)\.disabled = false/);
  assert.match(renderer, /\$\("#disconnect-button"\)\.addEventListener\("click", disconnect\)/);
});

test("control panel uses the ChordForge terminal theme", () => {
  assert.match(styles, /--bg:\s*#0c0c0c/);
  assert.match(styles, /--green:\s*#8fca8f/);
  assert.match(styles, /font:\s*13px\/1\.45 Consolas/);
  assert.match(styles, /border-radius:\s*0/);
  assert.match(styles, /button\.primary::before/);
});
