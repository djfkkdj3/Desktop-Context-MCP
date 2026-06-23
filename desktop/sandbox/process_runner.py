#!/usr/bin/env python3
from __future__ import annotations
import json, os, signal, subprocess, sys, threading

payload = json.loads(sys.stdin.readline() or "{}")
command = str(payload.get("command") or "")
args = [str(v) for v in (payload.get("args") or [])]
cwd = str(payload.get("cwd") or "/workspace")
env = os.environ.copy()
env.update({str(k): str(v) for k, v in (payload.get("env") or {}).items()})
shell = bool(payload.get("shell"))
if shell:
    argv = ["/bin/bash", "-lc", command]
else:
    argv = [command, *args]
child = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)

def stop(*_):
    try: os.killpg(child.pid, signal.SIGTERM)
    except Exception: pass
signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)

def pump(source, target):
    while True:
        chunk = source.read(65536)
        if not chunk: break
        target.buffer.write(chunk)
        target.flush()
threading.Thread(target=pump, args=(child.stdout, sys.stdout), daemon=True).start()
threading.Thread(target=pump, args=(child.stderr, sys.stderr), daemon=True).start()
def pump_stdin():
    try:
        while True:
            data = sys.stdin.buffer.read(65536)
            if not data: break
            if child.stdin:
                child.stdin.write(data)
                child.stdin.flush()
    except BrokenPipeError:
        pass
    finally:
        try:
            if child.stdin: child.stdin.close()
        except Exception:
            pass
threading.Thread(target=pump_stdin, daemon=True).start()
code = child.wait()
raise SystemExit(code)
