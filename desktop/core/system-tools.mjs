import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class SystemTools {
  constructor(nativeApi = {}, pythonManager = null) {
    this.nativeApi = nativeApi;
    this.pythonManager = pythonManager;
  }

  async info() {
    let python = null;
    try { python = this.pythonManager ? await this.pythonManager.info({}) : null; }
    catch (error) { python = { error: error.message }; }
    return {
      platform: process.platform,
      architecture: process.arch,
      release: os.release(),
      version: os.version(),
      type: os.type(),
      hostname: os.hostname(),
      user: os.userInfo(),
      homeDirectory: os.homedir(),
      tempDirectory: os.tmpdir(),
      currentDirectory: process.cwd(),
      uptimeSeconds: os.uptime(),
      loadAverage: os.loadavg(),
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      cpus: os.cpus(),
      networkInterfaces: os.networkInterfaces(),
      node: {
        executable: process.execPath,
        version: process.version,
        versions: process.versions,
        pid: process.pid
      },
      desktopHost: { runtime: "node-webview2", appData: process.env.LOCALAPPDATA || os.homedir() },
      python
    };
  }

  listEnvironment(args = {}) {
    const prefix = String(args.prefix || "").toLowerCase();
    const environment = Object.fromEntries(
      Object.entries(process.env)
        .filter(([name]) => !prefix || name.toLowerCase().startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, value]) => [name, value ?? ""])
    );
    return { count: Object.keys(environment).length, environment };
  }

  getEnvironment(args) {
    const name = String(args.name);
    return { name, exists: Object.prototype.hasOwnProperty.call(process.env, name), value: process.env[name] ?? null };
  }

  setEnvironment(args) {
    const name = String(args.name);
    if (args.value === null) delete process.env[name];
    else process.env[name] = String(args.value);
    return { name, exists: Object.prototype.hasOwnProperty.call(process.env, name), value: process.env[name] ?? null };
  }

  async openPath(args) {
    const target = path.resolve(String(args.path));
    if (this.nativeApi.shell) {
      const error = await this.nativeApi.shell.openPath(target);
      if (error) throw new Error(error);
      return { path: target, opened: true };
    }
    await this.openWithPlatform(target, false);
    return { path: target, opened: true };
  }

  async openUrl(args) {
    const target = String(args.url);
    if (this.nativeApi.shell) {
      await this.nativeApi.shell.openExternal(target);
      return { url: target, opened: true };
    }
    await this.openWithPlatform(target, true);
    return { url: target, opened: true };
  }

  async openWithPlatform(target, isUrl) {
    if (process.platform === "win32") {
      await execFileAsync("cmd.exe", ["/d", "/s", "/c", "start", "", target], { windowsHide: true });
    } else if (process.platform === "darwin") {
      await execFileAsync("open", [target]);
    } else {
      await execFileAsync("xdg-open", [target]);
    }
  }

  notify(args) {
    return { shown: false, silent: true, title: String(args.title || "Desktop Context MCP"), body: String(args.body || args.message || "") };
  }
}
