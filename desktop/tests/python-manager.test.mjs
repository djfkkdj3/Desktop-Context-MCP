import assert from "node:assert/strict";
import test from "node:test";
import { PythonManager } from "../core/python-manager.mjs";

const manager = new PythonManager();

test("one-shot Python executes real code and streams stdout before completion", async () => {
  const chunks = [];
  const result = await manager.execute(
    { code: "import json\nprint(json.dumps({'answer': 6*7}), flush=True)", timeout_ms: 30000 },
    { onStream: (stream, chunk) => chunks.push({ stream, chunk }) }
  );
  assert.equal(result.exitCode, 0);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { answer: 42 });
  assert.equal(chunks.filter((item) => item.stream === "stdout").map((item) => item.chunk).join(""), result.stdout);
});

test("persistent Python sessions retain variables, stream content, and return expression values", async () => {
  const started = await manager.startSession({ name: "test" });
  try {
    const streamed = [];
    const first = await manager.executeSession(
      { session_id: started.sessionId, code: "value = 40\nprint('stored', flush=True)" },
      { onStream: (stream, chunk) => streamed.push({ stream, chunk }) }
    );
    assert.equal(first.ok, true);
    assert.equal(first.stdout, "stored\n");
    assert.equal(streamed.filter((item) => item.stream === "stdout").map((item) => item.chunk).join(""), "stored\n");
    const second = await manager.executeSession({ session_id: started.sessionId, code: "value + 2" });
    assert.equal(second.ok, true);
    assert.equal(second.result, 42);
    assert.equal(second.repr, "42");
  } finally {
    await manager.stopSession({ session_id: started.sessionId });
  }
});
