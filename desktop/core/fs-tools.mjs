import { createHash } from "node:crypto";
import {
  access,
  appendFile,
  copyFile,
  cp,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile
} from "node:fs/promises";
import path from "node:path";

function normalizePath(value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("A non-empty path is required");
  return path.resolve(value);
}

function entryKind(stats) {
  if (stats.isFile()) return "file";
  if (stats.isDirectory()) return "directory";
  if (stats.isSymbolicLink()) return "symlink";
  if (stats.isSocket()) return "socket";
  if (stats.isFIFO()) return "fifo";
  if (stats.isCharacterDevice()) return "character-device";
  if (stats.isBlockDevice()) return "block-device";
  return "other";
}

function statObject(target, stats, resolved = null) {
  return {
    path: target,
    resolvedPath: resolved,
    type: entryKind(stats),
    size: stats.size,
    mode: stats.mode,
    uid: stats.uid,
    gid: stats.gid,
    device: stats.dev,
    inode: stats.ino,
    links: stats.nlink,
    accessedAt: stats.atime.toISOString(),
    modifiedAt: stats.mtime.toISOString(),
    changedAt: stats.ctime.toISOString(),
    createdAt: stats.birthtime.toISOString(),
    isFile: stats.isFile(),
    isDirectory: stats.isDirectory(),
    isSymbolicLink: stats.isSymbolicLink()
  };
}

function isHiddenName(name) {
  return name.startsWith(".") && name !== "." && name !== "..";
}

async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function globToRegExp(pattern) {
  const normalized = String(pattern || "**/*").replace(/\\/g, "/");
  let out = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const ch = normalized[index];
    const next = normalized[index + 1];
    if (ch === "*" && next === "*") {
      while (normalized[index + 1] === "*") index += 1;
      if (normalized[index + 1] === "/") {
        index += 1;
        out += "(?:.*/)?";
      } else {
        out += ".*";
      }
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      const end = normalized.indexOf("]", index + 1);
      if (end !== -1) {
        out += normalized.slice(index, end + 1);
        index = end;
      } else {
        out += "\\[";
      }
    } else {
      out += ch.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }
  out += "$";
  return new RegExp(out);
}

async function walk(base, options, visitor, depth = 0) {
  if (depth > options.maxDepth || options.count >= options.limit) return;
  const entries = await readdir(base, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (options.count >= options.limit) break;
    if (!options.includeHidden && isHiddenName(entry.name)) continue;
    const absolute = path.join(base, entry.name);
    const relative = path.relative(options.root, absolute).replace(/\\/g, "/");
    const result = await visitor(absolute, relative, entry, depth);
    if (result !== false) options.count += 1;
    if (entry.isDirectory() && depth < options.maxDepth) {
      await walk(absolute, options, visitor, depth + 1);
    }
  }
}

export class FileSystemTools {
  async stat(args) {
    const target = normalizePath(args.path);
    const stats = args.follow_symlinks === false ? await lstat(target) : await stat(target);
    let resolved = null;
    try { resolved = await realpath(target); } catch { /* unavailable for dangling links */ }
    return statObject(target, stats, resolved);
  }

  async list(args) {
    const root = normalizePath(args.path);
    const rootStats = await stat(root);
    if (!rootStats.isDirectory()) throw new Error(`${root} is not a directory`);
    const recursive = Boolean(args.recursive);
    const maxDepth = recursive ? Math.max(0, Number(args.max_depth ?? 100)) : 0;
    const limit = Math.max(1, Number(args.limit ?? 10000));
    const results = [];
    const options = { root, maxDepth, limit, count: 0, includeHidden: args.include_hidden !== false };
    await walk(root, options, async (absolute, relative) => {
      const stats = await lstat(absolute);
      results.push({
        name: path.basename(absolute),
        relativePath: relative,
        ...statObject(absolute, stats)
      });
      return true;
    });
    return { path: root, recursive, count: results.length, truncated: results.length >= limit, entries: results };
  }

  async glob(args) {
    const root = normalizePath(args.base_path);
    const pattern = String(args.pattern || "**/*");
    const matcher = globToRegExp(pattern);
    const limit = Math.max(1, Number(args.limit ?? 10000));
    const results = [];
    const options = { root, maxDepth: 100, limit, count: 0, includeHidden: args.include_hidden !== false };
    await walk(root, options, async (absolute, relative, dirent) => {
      if (!matcher.test(relative)) return false;
      if (dirent.isDirectory() && !args.include_directories) return false;
      const stats = await lstat(absolute);
      results.push({ relativePath: relative, ...statObject(absolute, stats) });
      return true;
    });
    return { basePath: root, pattern, count: results.length, truncated: results.length >= limit, entries: results };
  }

  async readText(args) {
    const target = normalizePath(args.path);
    const encoding = args.encoding || "utf8";
    const offset = Math.max(0, Number(args.offset ?? 0));
    const length = args.length === undefined ? null : Math.max(0, Number(args.length));
    const handle = await open(target, "r");
    try {
      const info = await handle.stat();
      const bytes = length === null ? Math.max(0, info.size - offset) : Math.min(length, Math.max(0, info.size - offset));
      const buffer = Buffer.alloc(bytes);
      const read = bytes ? await handle.read(buffer, 0, bytes, offset) : { bytesRead: 0 };
      return {
        path: target,
        encoding,
        offset,
        bytesRead: read.bytesRead,
        fileSize: info.size,
        eof: offset + read.bytesRead >= info.size,
        text: buffer.subarray(0, read.bytesRead).toString(encoding)
      };
    } finally {
      await handle.close();
    }
  }

  async readBinary(args) {
    const result = await this.readText({ ...args, encoding: "base64" });
    return { ...result, base64: result.text, text: undefined };
  }

  async writeText(args) {
    const target = normalizePath(args.path);
    if (args.create_parents !== false) await mkdir(path.dirname(target), { recursive: true });
    const operation = args.append ? appendFile : writeFile;
    await operation(target, String(args.text ?? ""), { encoding: args.encoding || "utf8" });
    return this.stat({ path: target, follow_symlinks: true });
  }

  async writeBinary(args) {
    const target = normalizePath(args.path);
    if (args.create_parents !== false) await mkdir(path.dirname(target), { recursive: true });
    const data = Buffer.from(String(args.base64 || ""), "base64");
    const operation = args.append ? appendFile : writeFile;
    await operation(target, data);
    return { ...(await this.stat({ path: target, follow_symlinks: true })), bytesWritten: data.length };
  }

  async mkdir(args) {
    const target = normalizePath(args.path);
    await mkdir(target, { recursive: args.recursive !== false });
    return this.stat({ path: target, follow_symlinks: true });
  }

  async copy(args) {
    const source = normalizePath(args.source);
    const destination = normalizePath(args.destination);
    const sourceStats = await lstat(source);
    if (await pathExists(destination)) {
      if (!args.overwrite) throw new Error(`Destination already exists: ${destination}`);
      await rm(destination, { recursive: true, force: true });
    }
    await mkdir(path.dirname(destination), { recursive: true });
    if (sourceStats.isDirectory()) {
      await cp(source, destination, {
        recursive: true,
        force: Boolean(args.overwrite),
        preserveTimestamps: Boolean(args.preserve_timestamps)
      });
    } else {
      await copyFile(source, destination);
    }
    return { source, destination, result: await this.stat({ path: destination, follow_symlinks: false }) };
  }

  async move(args) {
    const source = normalizePath(args.source);
    const destination = normalizePath(args.destination);
    if (await pathExists(destination)) {
      if (!args.overwrite) throw new Error(`Destination already exists: ${destination}`);
      await rm(destination, { recursive: true, force: true });
    }
    await mkdir(path.dirname(destination), { recursive: true });
    await rename(source, destination);
    return { source, destination, result: await this.stat({ path: destination, follow_symlinks: false }) };
  }

  async delete(args) {
    const target = normalizePath(args.path);
    const before = await lstat(target);
    if (before.isDirectory()) {
      await rm(target, { recursive: Boolean(args.recursive), force: Boolean(args.force) });
    } else {
      await unlink(target);
    }
    return { path: target, deleted: true, type: entryKind(before) };
  }

  async hash(args) {
    const target = normalizePath(args.path);
    const data = await readFile(target);
    const algorithms = Array.isArray(args.algorithms) && args.algorithms.length ? args.algorithms : ["sha256"];
    const hashes = {};
    for (const algorithm of algorithms) hashes[algorithm] = createHash(algorithm).update(data).digest("hex");
    return { path: target, bytes: data.length, hashes };
  }
}
