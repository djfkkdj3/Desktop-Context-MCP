#!/usr/bin/env python3
from __future__ import annotations

import ast
import contextlib
import io
import json
import os
import sys
import traceback
from typing import Any

_PROTOCOL_OUT = sys.stdout
_GLOBALS: dict[str, Any] = {
    "__name__": "__desktop_mcp_session__",
    "__package__": None,
    "__builtins__": __builtins__,
}


def _json_safe(value: Any) -> Any:
    try:
        json.dumps(value)
        return value
    except Exception:
        return None


def _execute(code: str) -> tuple[Any, bool]:
    tree = ast.parse(code, mode="exec")
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        expression = ast.Expression(tree.body[-1].value)
        body = ast.Module(body=tree.body[:-1], type_ignores=[])
        if body.body:
            exec(compile(body, "<desktop-mcp-session>", "exec"), _GLOBALS, _GLOBALS)
        value = eval(compile(expression, "<desktop-mcp-session>", "eval"), _GLOBALS, _GLOBALS)
        return value, True
    exec(compile(tree, "<desktop-mcp-session>", "exec"), _GLOBALS, _GLOBALS)
    return None, False


class _StreamingCapture(io.TextIOBase):
    def __init__(self, request_id: str, stream_name: str) -> None:
        self.request_id = request_id
        self.stream_name = stream_name
        self.parts: list[str] = []

    def write(self, value: str) -> int:
        text = str(value)
        if text:
            self.parts.append(text)
            _send({"type": "stream", "id": self.request_id, "stream": self.stream_name, "data": text})
        return len(text)

    def flush(self) -> None:
        _PROTOCOL_OUT.flush()

    def getvalue(self) -> str:
        return "".join(self.parts)


def _handle(message: dict[str, Any]) -> dict[str, Any]:
    request_id = str(message.get("id", ""))
    code = str(message.get("code", ""))
    cwd = message.get("cwd")
    env = message.get("env") or {}
    stdout = _StreamingCapture(request_id, "stdout")
    stderr = _StreamingCapture(request_id, "stderr")
    old_cwd = os.getcwd()
    old_env: dict[str, str | None] = {}
    try:
        if cwd:
            os.chdir(os.fspath(cwd))
        for key, value in env.items():
            key = str(key)
            old_env[key] = os.environ.get(key)
            os.environ[key] = str(value)
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            value, had_expression = _execute(code)
        result = {
            "id": request_id,
            "ok": True,
            "stdout": stdout.getvalue(),
            "stderr": stderr.getvalue(),
            "hadExpression": had_expression,
            "result": _json_safe(value),
            "repr": repr(value) if had_expression else None,
            "type": type(value).__name__ if had_expression else None,
        }
    except BaseException as error:
        result = {
            "id": request_id,
            "ok": False,
            "stdout": stdout.getvalue(),
            "stderr": stderr.getvalue(),
            "error": {
                "name": type(error).__name__,
                "message": str(error),
                "traceback": traceback.format_exc(),
            },
        }
    finally:
        try:
            os.chdir(old_cwd)
        except Exception:
            pass
        for key, old_value in old_env.items():
            if old_value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = old_value
    return result


def _send(value: dict[str, Any]) -> None:
    _PROTOCOL_OUT.write(json.dumps(value, ensure_ascii=False, default=repr) + "\n")
    _PROTOCOL_OUT.flush()


def main() -> int:
    _send({"type": "ready", "pid": os.getpid(), "python": sys.executable, "version": sys.version})
    for raw in sys.stdin:
        try:
            message = json.loads(raw)
            if message.get("type") == "stop":
                _send({"type": "stopped"})
                return 0
            _send(_handle(message))
        except BaseException as error:
            _send({
                "id": "",
                "ok": False,
                "stdout": "",
                "stderr": "",
                "error": {
                    "name": type(error).__name__,
                    "message": str(error),
                    "traceback": traceback.format_exc(),
                },
            })
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
