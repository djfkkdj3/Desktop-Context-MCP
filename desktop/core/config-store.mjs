import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function normalizeWorkerUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const url = new URL(raw);
  url.hash = "";
  url.search = "";
  url.pathname = url.pathname
    .replace(/\/(mcp|admin\/bridge-ticket|admin\/bridge-status)\/?$/i, "")
    .replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function normalizeConfig(input = {}, existing = {}) {
  const merged = { ...existing, ...input };
  return {
    workerUrl: normalizeWorkerUrl(merged.workerUrl || ""),
    accessKey: String(merged.accessKey || "").trim(),
    desktopName: String(merged.desktopName || merged.browserName || "Desktop MCP Host").trim().slice(0, 120) || "Desktop MCP Host",
    clientId: String(merged.clientId || existing.clientId || randomUUID()).trim().slice(0, 120),
    autoConnect: merged.autoConnect !== false,
    startUrl: String(merged.startUrl || "https://www.google.com/").trim() || "about:blank",
    python: String(merged.python || "").trim(),
    sandboxMode: String(merged.sandboxMode || "windows-workspace"),
    containerEngine: "windows-process",
    sandboxImage: String(merged.sandboxImage || "windows-workspace").trim() || "windows-workspace",
    sandboxScreen: String(merged.sandboxScreen || "1920x1080x24").trim() || "1920x1080x24",
    sandboxMemory: String(merged.sandboxMemory || "").trim(),
    sandboxCpus: String(merged.sandboxCpus || "").trim(),
    sandboxNetwork: String(merged.sandboxNetwork || "host").trim() || "host",
    keepSandboxesRunning: merged.keepSandboxesRunning === true,
    lastSavedAt: new Date().toISOString()
  };
}

export class ConfigStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.value = null;
  }

  async load() {
    if (this.value) return this.value;
    let stored = {};
    try { stored = JSON.parse(await readFile(this.filePath, "utf8")); }
    catch { /* first launch */ }
    this.value = normalizeConfig(stored);
    return this.value;
  }

  async save(patch = {}) {
    const current = await this.load();
    this.value = normalizeConfig(patch, current);
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.value, null, 2) + "\n", "utf8");
    return this.value;
  }

  publicValue(config = this.value) {
    if (!config) return null;
    return { ...config, accessKeyConfigured: Boolean(config.accessKey), accessKey: config.accessKey };
  }
}
