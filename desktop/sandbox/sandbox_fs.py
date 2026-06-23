#!/usr/bin/env python3
from __future__ import annotations
import base64, fnmatch, hashlib, json, os, pathlib, shutil, stat as statmod, sys
from datetime import datetime, timezone

ROOT = pathlib.Path(os.environ.get("DESKTOP_MCP_WORKSPACE", "/workspace")).resolve()

def resolve(value: str, allow_missing: bool = True) -> pathlib.Path:
    raw = str(value or ".")
    candidate = pathlib.Path(raw)
    if not candidate.is_absolute(): candidate = ROOT / candidate
    candidate = candidate.resolve(strict=False)
    if candidate != ROOT and ROOT not in candidate.parents:
        raise ValueError(f"Path escapes sandbox workspace: {raw}")
    if not allow_missing and not candidate.exists(): raise FileNotFoundError(str(candidate))
    return candidate

def dt(value):
    return datetime.fromtimestamp(value, tz=timezone.utc).isoformat()

def info(p: pathlib.Path, follow=True):
    s = p.stat() if follow else p.lstat()
    mode = s.st_mode
    kind = "directory" if statmod.S_ISDIR(mode) else "file" if statmod.S_ISREG(mode) else "symlink" if statmod.S_ISLNK(mode) else "other"
    return {"path": str(p.relative_to(ROOT)) if p != ROOT else ".", "sandboxPath": str(p), "type": kind, "size": s.st_size, "mode": s.st_mode,
      "uid": s.st_uid, "gid": s.st_gid, "inode": s.st_ino, "links": s.st_nlink, "accessedAt": dt(s.st_atime), "modifiedAt": dt(s.st_mtime),
      "changedAt": dt(s.st_ctime), "isFile": statmod.S_ISREG(mode), "isDirectory": statmod.S_ISDIR(mode), "isSymbolicLink": statmod.S_ISLNK(mode)}

def main(action, a):
    if action == "stat": return info(resolve(a["path"], False), a.get("follow_symlinks", True))
    if action in ("list", "glob"):
        root = resolve(a.get("path") if action == "list" else a.get("base_path"), False)
        recursive = bool(a.get("recursive")) if action == "list" else True
        max_depth = int(a.get("max_depth", 100 if recursive else 0))
        limit = max(1, min(100000, int(a.get("limit", 10000))))
        hidden = a.get("include_hidden", True)
        pattern = str(a.get("pattern", "**/*"))
        out=[]
        for current, dirs, files in os.walk(root):
            rel_dir = pathlib.Path(current).relative_to(root)
            depth = len(rel_dir.parts)
            if not hidden: dirs[:] = [d for d in dirs if not d.startswith('.')]
            if depth >= max_depth: dirs[:] = []
            names = sorted(files + (dirs if (action == "list" or a.get("include_directories")) else []))
            for name in names:
                if not hidden and name.startswith('.'): continue
                p = pathlib.Path(current) / name
                rel = p.relative_to(root).as_posix()
                if action == "glob" and not fnmatch.fnmatch(rel, pattern): continue
                item=info(p, False); item["name"]=name; item["relativePath"]=rel; out.append(item)
                if len(out)>=limit: break
            if len(out)>=limit: break
            if not recursive and action == "list": dirs[:] = []
        return {"path" if action=="list" else "basePath": str(root.relative_to(ROOT)) or ".", "count":len(out), "truncated":len(out)>=limit, "entries":out, **({"pattern":pattern} if action=="glob" else {"recursive":recursive})}
    if action in ("read_text", "read_binary"):
        p=resolve(a["path"], False); offset=max(0,int(a.get("offset",0))); data=p.read_bytes(); length=a.get("length"); chunk=data[offset:] if length is None else data[offset:offset+max(0,int(length))]
        if action=="read_binary": return {"path":str(p.relative_to(ROOT)),"offset":offset,"bytesRead":len(chunk),"fileSize":len(data),"eof":offset+len(chunk)>=len(data),"base64":base64.b64encode(chunk).decode()}
        enc=str(a.get("encoding","utf8")).replace("utf8","utf-8").replace("utf16le","utf-16-le"); return {"path":str(p.relative_to(ROOT)),"encoding":enc,"offset":offset,"bytesRead":len(chunk),"fileSize":len(data),"eof":offset+len(chunk)>=len(data),"text":chunk.decode(enc, errors="replace")}
    if action in ("write_text", "write_binary"):
        p=resolve(a["path"]); p.parent.mkdir(parents=True,exist_ok=True)
        data=(base64.b64decode(str(a.get("base64", ""))) if action=="write_binary" else str(a.get("text","")).encode(str(a.get("encoding","utf8")).replace("utf8","utf-8")))
        with p.open("ab" if a.get("append") else "wb") as f: f.write(data)
        result=info(p); result["bytesWritten"]=len(data); return result
    if action=="mkdir": p=resolve(a["path"]); p.mkdir(parents=a.get("recursive",True),exist_ok=True); return info(p)
    if action in ("copy","move"):
        src=resolve(a["source"],False); dst=resolve(a["destination"])
        if dst.exists() or dst.is_symlink():
            if not a.get("overwrite"): raise FileExistsError(str(dst))
            shutil.rmtree(dst) if dst.is_dir() and not dst.is_symlink() else dst.unlink()
        dst.parent.mkdir(parents=True,exist_ok=True)
        if action=="move": shutil.move(str(src),str(dst))
        elif src.is_dir(): shutil.copytree(src,dst,copy_function=shutil.copy2 if a.get("preserve_timestamps") else shutil.copy)
        else: shutil.copy2(src,dst) if a.get("preserve_timestamps") else shutil.copy(src,dst)
        return {"source":str(src.relative_to(ROOT)),"destination":str(dst.relative_to(ROOT)),"result":info(dst,False)}
    if action=="delete":
        p=resolve(a["path"],False); kind=info(p,False)["type"]
        if p.is_dir() and not p.is_symlink(): shutil.rmtree(p) if a.get("recursive") else p.rmdir()
        else: p.unlink()
        return {"path":str(p.relative_to(ROOT)),"deleted":True,"type":kind}
    if action=="hash":
        p=resolve(a["path"],False); data=p.read_bytes(); algs=a.get("algorithms") or ["sha256"]
        return {"path":str(p.relative_to(ROOT)),"bytes":len(data),"hashes":{x:hashlib.new(x,data).hexdigest() for x in algs}}
    raise ValueError(f"Unknown fs action: {action}")

try:
    action=sys.argv[1]; args=json.loads(sys.stdin.read() or "{}")
    print(json.dumps({"ok":True,"result":main(action,args)},default=str))
except BaseException as e:
    import traceback
    print(json.dumps({"ok":False,"error":{"name":type(e).__name__,"message":str(e),"traceback":traceback.format_exc()}}))
    raise SystemExit(1)
