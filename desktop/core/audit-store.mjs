import { createReadStream } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";

function now() { return new Date().toISOString(); }

function cloneSafe(value) {
  try { return JSON.parse(JSON.stringify(value)); }
  catch { return { preview: String(value) }; }
}

export class AuditStore {
  constructor({ rootDir, maxFileBytes = 256 * 1024 * 1024 }) {
    this.rootDir = path.resolve(rootDir);
    this.filePath = path.join(this.rootDir, "tool-calls.jsonl");
    this.maxFileBytes = Math.max(4 * 1024 * 1024, Number(maxFileBytes || 0));
    this.queue = Promise.resolve();
    this.sequence = 0;
  }

  async initialize() {
    await mkdir(this.rootDir, { recursive: true });
    try {
      const contents = await readFile(this.filePath, "utf8");
      const last = contents.trim().split(/\r?\n/).at(-1);
      if (last) this.sequence = Number(JSON.parse(last).sequence || 0);
    } catch { /* first launch */ }
  }

  record(entry = {}) {
    const safeEntry = cloneSafe(entry);
    const record = {
      ...safeEntry,
      ...(safeEntry.sequence === undefined ? {} : { sourceSequence: safeEntry.sequence }),
      sequence: ++this.sequence,
      at: safeEntry.at || now()
    };
    this.queue = this.queue.catch(() => {}).then(async () => {
      await mkdir(this.rootDir, { recursive: true });
      await this.rotateIfNeeded();
      await appendFile(this.filePath, JSON.stringify(record) + "\n", "utf8");
    });
    return record;
  }

  async rotateIfNeeded() {
    try {
      const info = await stat(this.filePath);
      if (info.size < this.maxFileBytes) return;
      const archive = path.join(this.rootDir, `tool-calls-${Date.now()}.jsonl`);
      await rename(this.filePath, archive);
    } catch { /* file absent */ }
  }

  async query({ limit = 500, kind = "", tool = "", conversationId = "", instanceId = "", taskId = "", status = "", search = "" } = {}) {
    await this.queue.catch(() => {});
    const max = Math.min(5000, Math.max(1, Number(limit || 500)));
    const filters = {
      kind: String(kind || "").toLowerCase(),
      tool: String(tool || "").toLowerCase(),
      conversationId: String(conversationId || ""),
      instanceId: String(instanceId || ""),
      taskId: String(taskId || ""),
      status: String(status || "").toLowerCase(),
      search: String(search || "").toLowerCase()
    };
    const records = [];
    try {
      const input = createReadStream(this.filePath, { encoding: "utf8" });
      const lines = readline.createInterface({ input, crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (!this.matches(record, filters)) continue;
        records.push(record);
        if (records.length > max) records.shift();
      }
    } catch { /* no log yet */ }
    records.reverse();
    return { count: records.length, records, filePath: this.filePath };
  }

  matches(record, filters) {
    if (filters.kind && String(record.kind || "").toLowerCase() !== filters.kind) return false;
    if (filters.tool && String(record.tool || record.name || "").toLowerCase() !== filters.tool) return false;
    if (filters.conversationId && String(record.conversationId || "") !== filters.conversationId) return false;
    if (filters.instanceId && String(record.instanceId || "") !== filters.instanceId) return false;
    if (filters.taskId && String(record.taskId || "") !== filters.taskId) return false;
    if (filters.status && String(record.status || record.state || "").toLowerCase() !== filters.status) return false;
    if (filters.search) {
      let text = "";
      try { text = JSON.stringify(record).toLowerCase(); } catch { text = String(record).toLowerCase(); }
      if (!text.includes(filters.search)) return false;
    }
    return true;
  }

  async stats() {
    await this.queue.catch(() => {});
    const recent = await this.query({ limit: 5000 });
    let bytes = 0;
    try { bytes = (await stat(this.filePath)).size; } catch { /* absent */ }
    const byStatus = {};
    const byTool = {};
    for (const record of recent.records) {
      const status = String(record.status || record.state || record.kind || "unknown");
      byStatus[status] = (byStatus[status] || 0) + 1;
      const tool = String(record.tool || record.name || "unknown");
      byTool[tool] = (byTool[tool] || 0) + 1;
    }
    return { filePath: this.filePath, bytes, retainedSample: recent.count, totalSequence: this.sequence, byStatus, byTool };
  }

  async clear() {
    await this.queue.catch(() => {});
    await rm(this.filePath, { force: true });
    this.sequence = 0;
    return { cleared: true, filePath: this.filePath };
  }
}

