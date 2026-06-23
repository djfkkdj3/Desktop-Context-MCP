import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EventEmitter } from "node:events";
import { SandboxManager } from "../core/sandbox-manager.mjs";

function fakeRunner() {
  const calls = [];
  const runner = async (command, args, options = {}) => {
    calls.push([command, [...args], options]);
    return { exitCode: 0, stdout: "", stderr: "", durationMs: 1, command, args };
  };
  return { runner, calls };
}

test("Windows workspaces isolate model instances without Docker or Podman", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-winws-"));
  const fake = fakeRunner();
  const manager = new SandboxManager({ rootDir: root, runner: fake.runner, config: { keepSandboxesRunning: true } });
  try {
    const modelA = { conversationId: "shared-conversation", instanceId: "model-a" };
    const modelB = { conversationId: "shared-conversation", instanceId: "model-b" };
    const [a1, a2, b] = await Promise.all([manager.ensure(modelA), manager.ensure(modelA), manager.ensure(modelB)]);
    assert.equal(a1.name, a2.name);
    assert.notEqual(a1.name, b.name);
    assert.notEqual(a1.workspace, b.workspace);
    assert.equal(a1.conversationId, b.conversationId);
    assert.notEqual(a1.instanceId, b.instanceId);
    assert.equal(manager.publicSandbox(a1).runtime, "windows-workspace");
    assert.equal(manager.publicSandbox(a1).engine, "windows-process");
    assert.equal(manager.publicSandbox(a1).isolated, true);
    assert.equal(manager.publicSandbox(a1).silent, true);

    const result = await manager.run(modelA, "python3", ["-c", "print('ok')"], { cwd: "/workspace" });
    assert.equal(result.sandbox.hostWorkspace, a1.workspace);
    assert.match(fake.calls.at(-1)[0], /python/i);
    assert.equal(fake.calls.at(-1)[2].cwd, a1.workspace);
    assert.equal(fake.calls.at(-1)[2].env.DESKTOP_MCP_WORKSPACE, a1.workspace);

    manager.processes.set("owned-process", { sandbox: a1 });
    manager.pythonSessions.set("owned-session", { sandbox: a1, endedAt: null });
    assert.equal(manager.requireProcess("owned-process", modelA).sandbox.key, a1.key);
    assert.throws(() => manager.requireProcess("owned-process", modelB), /another model instance/);
    assert.equal(manager.requirePythonSession("owned-session", modelA).sandbox.key, a1.key);
    assert.throws(() => manager.requirePythonSession("owned-session", modelB), /another model instance/);
    manager.processes.clear();
    manager.pythonSessions.clear();
  } finally {
    await manager.stopAll();
    await rm(root, { recursive: true, force: true });
  }
});


test("hidden browser can be closed by the model and optionally clear its isolated profile", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-browser-close-"));
  const killed = [];
  const fakeChild = new EventEmitter();
  fakeChild.pid = 12345;
  fakeChild.exitCode = null;
  fakeChild.kill = (signal) => { killed.push(signal); fakeChild.exitCode = 0; fakeChild.emit("exit", 0, signal); };
  const manager = new SandboxManager({ rootDir: root, runner: fakeRunner().runner, config: {} });
  try {
    const context = { conversationId: "browser", instanceId: "closer" };
    const sandbox = await manager.ensure(context);
    manager.browsers.set(sandbox.key, { child: fakeChild, port: sandbox.port, browser: "msedge.exe" });
    const result = await manager.closeBrowser(context, { clear_profile: true });
    assert.equal(result.closed, true);
    assert.equal(result.profileCleared, true);
    assert.equal(manager.browsers.has(sandbox.key), false);
    assert.equal(killed.length, 1);
  } finally {
    await manager.stopAll();
    await rm(root, { recursive: true, force: true });
  }
});

test("removeSandbox deletes the selected workspace by key or winws name", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-remove-winws-"));
  const manager = new SandboxManager({ rootDir: root, runner: fakeRunner().runner, config: {} });
  try {
    const context = { conversationId: "remove-conversation", instanceId: "remove-instance" };
    const sandbox = await manager.ensure(context);
    const listedBefore = await manager.listSandboxes();
    assert.equal(listedBefore.sandboxes.length, 1);
    assert.equal(listedBefore.sandboxes[0].key, sandbox.key);

    const removed = await manager.removeSandbox({ name: sandbox.name, delete_workspace: true }, { conversationId: "control-panel", instanceId: "control-panel" });
    assert.equal(removed.removed, true);
    assert.equal(removed.key, sandbox.key);
    assert.equal(removed.workspaceDeleted, true);
    const listedAfter = await manager.listSandboxes();
    assert.equal(listedAfter.sandboxes.length, 0);
  } finally {
    await manager.stopAll();
    await rm(root, { recursive: true, force: true });
  }
});
