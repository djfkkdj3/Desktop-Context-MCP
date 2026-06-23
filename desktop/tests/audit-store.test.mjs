import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AuditStore } from "../core/audit-store.mjs";

test("audit records survive reload, preserve order, and support control-panel filters", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-audit-"));
  try {
    const store = new AuditStore({ rootDir: root });
    await store.initialize();
    const first = store.record({ sequence: 99, kind: "task", status: "accepted", tool: "python_execute", taskId: "task-a", conversationId: "shared", instanceId: "model-a", arguments: { code: "print(1)" } });
    const second = store.record({ kind: "task", status: "completed", tool: "shell_execute", taskId: "task-b", conversationId: "shared", instanceId: "model-b", result: { exitCode: 0 } });
    await store.queue;
    assert.equal(first.sequence, 1);
    assert.equal(first.sourceSequence, 99);
    assert.equal(second.sequence, 2);

    const reloaded = new AuditStore({ rootDir: root });
    await reloaded.initialize();
    assert.equal(reloaded.sequence, 2);
    const all = await reloaded.query({ limit: 10 });
    assert.deepEqual(all.records.map((item) => item.taskId), ["task-b", "task-a"]);
    assert.equal((await reloaded.query({ instanceId: "model-a" })).records[0].tool, "python_execute");
    assert.equal((await reloaded.query({ tool: "shell_execute", status: "completed" })).count, 1);
    assert.equal((await reloaded.query({ search: "print(1)" })).count, 1);

    reloaded.record({ kind: "task", status: "failed", tool: "python_execute", taskId: "task-c", conversationId: "other", instanceId: "model-c", error: { message: "boom" } });
    await reloaded.queue;
    const raw = await readFile(reloaded.filePath, "utf8");
    assert.equal(raw.trim().split(/\r?\n/).length, 3);
    const stats = await reloaded.stats();
    assert.equal(stats.totalSequence, 3);
    assert.equal(stats.byTool.python_execute, 2);

    await reloaded.clear();
    assert.equal((await reloaded.query()).count, 0);
    assert.equal(reloaded.sequence, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
