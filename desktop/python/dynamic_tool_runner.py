#!/usr/bin/env python3
from __future__ import annotations

import argparse
import ast
import asyncio
import contextlib
import importlib.util
import inspect
import io
import json
import os
import sys
import traceback
from pathlib import Path
from types import ModuleType
from typing import Any

_PROTOCOL_OUT = sys.stdout


def _send(value: dict[str, Any]) -> None:
    _PROTOCOL_OUT.write(json.dumps(value, ensure_ascii=False, default=lambda item: {"__repr__": repr(item)}) + "\n")
    _PROTOCOL_OUT.flush()


def _validate(source_path: Path) -> dict[str, Any]:
    source = source_path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(source_path), mode="exec")
    entrypoints = [
        node.name
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "main"
    ]
    if not entrypoints:
        raise ValueError("Dynamic tool source must define a top-level main function")
    compile(tree, str(source_path), "exec")
    return {"ok": True, "entrypoint": "main", "sourcePath": str(source_path)}


def _load_module(source_path: Path) -> ModuleType:
    module_name = f"desktop_mcp_dynamic_{source_path.stem}_{os.getpid()}"
    spec = importlib.util.spec_from_file_location(module_name, source_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load dynamic tool module: {source_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _invoke(function: Any, arguments: dict[str, Any], context: dict[str, Any]) -> Any:
    signature = inspect.signature(function)
    positional = [
        parameter
        for parameter in signature.parameters.values()
        if parameter.kind in (parameter.POSITIONAL_ONLY, parameter.POSITIONAL_OR_KEYWORD)
    ]
    has_varargs = any(parameter.kind == parameter.VAR_POSITIONAL for parameter in signature.parameters.values())
    if has_varargs or len(positional) >= 2:
        value = function(arguments, context)
    elif len(positional) == 1:
        value = function(arguments)
    else:
        value = function()
    if inspect.isawaitable(value):
        return asyncio.run(value)
    return value


class _StreamingCapture(io.TextIOBase):
    def __init__(self, stream_name: str) -> None:
        self.stream_name = stream_name
        self.parts: list[str] = []

    def write(self, value: str) -> int:
        text = str(value)
        if text:
            self.parts.append(text)
            _send({"type": "stream", "stream": self.stream_name, "data": text})
        return len(text)

    def flush(self) -> None:
        _PROTOCOL_OUT.flush()

    def getvalue(self) -> str:
        return "".join(self.parts)


def _run(source_path: Path, payload: dict[str, Any]) -> dict[str, Any]:
    arguments = payload.get("arguments") or {}
    context = payload.get("context") or {}
    if not isinstance(arguments, dict):
        raise TypeError("Dynamic tool arguments must be a JSON object")
    if not isinstance(context, dict):
        raise TypeError("Dynamic tool context must be a JSON object")

    cache_dir = Path(str(context.get("cache_dir") or source_path.parent)).resolve()
    cache_dir.mkdir(parents=True, exist_ok=True)
    os.environ["DESKTOP_MCP_CONVERSATION_ID"] = str(context.get("conversation_id") or "")
    os.environ["DESKTOP_MCP_TOOL_NAME"] = str(context.get("tool_name") or source_path.stem)
    os.environ["DESKTOP_MCP_TOOL_CACHE_DIR"] = str(cache_dir)
    os.environ["DESKTOP_MCP_TOOL_STATE_PATH"] = str(context.get("state_path") or cache_dir / "state.json")

    stdout = _StreamingCapture("stdout")
    stderr = _StreamingCapture("stderr")
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        module = _load_module(source_path)
        function = getattr(module, "main", None)
        if not callable(function):
            raise TypeError("Dynamic tool source must expose a callable main function")
        result = _invoke(function, arguments, context)
    return {
        "ok": True,
        "result": result,
        "stdout": stdout.getvalue(),
        "stderr": stderr.getvalue(),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("--validate", action="store_true")
    options = parser.parse_args()
    source_path = Path(options.source).resolve()
    try:
        if options.validate:
            _send(_validate(source_path))
            return 0
        raw = sys.stdin.read()
        payload = json.loads(raw or "{}")
        _send(_run(source_path, payload))
        return 0
    except BaseException as error:
        _send({
            "ok": False,
            "error": {
                "name": type(error).__name__,
                "message": str(error),
                "traceback": traceback.format_exc(),
            },
        })
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
