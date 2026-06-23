import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FileSystemTools } from "../core/fs-tools.mjs";
import { ProcessManager } from "../core/process-manager.mjs";

const fsTools = new FileSystemTools();

test("filesystem tools preserve text, binary, glob, copy, move, and hash behavior", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-mcp-fs-"));
  try {
    const source = path.join(root, "a", "sample.py");
    await fsTools.writeText({ path: source, text: "print('ok')\n", create_parents: true });
    const read = await fsTools.readText({ path: source });
    assert.equal(read.text, "print('ok')\n");
    const found = await fsTools.glob({ base_path: root, pattern: "**/*.py" });
    assert.equal(found.count, 1);
    const hash = await fsTools.hash({ path: source, algorithms: ["sha256"] });
    assert.equal(hash.hashes.sha256.length, 64);
    const copy = path.join(root, "copy.py");
    await fsTools.copy({ source, destination: copy, overwrite: true });
    const moved = path.join(root, "moved.py");
    await fsTools.move({ source: copy, destination: moved, overwrite: true });
    assert.equal(await readFile(moved, "utf8"), "print('ok')\n");
    await fsTools.delete({ path: moved, force: true });
    await assert.rejects(() => fsTools.stat({ path: moved }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("shell and managed processes expose output, stdin, and status", async () => {
  const manager = new ProcessManager();
  try {
    const shell = await manager.executeShell({ command: `${process.execPath} -e "process.stdout.write('shell-ok')"`, timeout_ms: 30000 });
    assert.equal(shell.exitCode, 0);
    assert.equal(shell.stdout, "shell-ok");

    const started = manager.start({ command: process.execPath, args: ["-e", "process.stdin.once('data',d=>{console.log('got:'+d.toString().trim());process.exit(0)})"] });
    manager.write({ process_id: started.processId, data: "hello", newline: true, close: true });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const read = manager.read({ process_id: started.processId });
    assert.match(read.stdout, /got:hello/);
    assert.equal(read.running, false);
  } finally {
    await manager.stopAll();
  }
});
