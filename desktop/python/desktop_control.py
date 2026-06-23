#!/usr/bin/env python3
from __future__ import annotations

import json
import math
import os
import platform
import shutil
import subprocess
import sys
import time
from typing import Any

SYSTEM = platform.system().lower()


def fail(message: str) -> None:
    raise RuntimeError(message)


def run(command: list[str], *, input_text: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(command, input=input_text, text=True, capture_output=True, check=False)


def require(command: str) -> str:
    resolved = shutil.which(command)
    if not resolved:
        fail(f"Required desktop utility is not installed: {command}")
    return resolved


if SYSTEM == "windows":
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    INPUT_MOUSE = 0
    INPUT_KEYBOARD = 1
    KEYEVENTF_KEYUP = 0x0002
    KEYEVENTF_UNICODE = 0x0004
    MOUSEEVENTF_MOVE = 0x0001
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    MOUSEEVENTF_RIGHTDOWN = 0x0008
    MOUSEEVENTF_RIGHTUP = 0x0010
    MOUSEEVENTF_MIDDLEDOWN = 0x0020
    MOUSEEVENTF_MIDDLEUP = 0x0040
    SW_HIDE = 0
    SW_SHOWNORMAL = 1
    SW_SHOWMINIMIZED = 2
    SW_SHOWMAXIMIZED = 3
    SW_RESTORE = 9
    WM_CLOSE = 0x0010

    ULONG_PTR = wintypes.WPARAM

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", wintypes.LONG),
            ("dy", wintypes.LONG),
            ("mouseData", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]

    class INPUT_UNION(ctypes.Union):
        _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _anonymous_ = ("u",)
        _fields_ = [("type", wintypes.DWORD), ("u", INPUT_UNION)]

    class RECT(ctypes.Structure):
        _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG), ("right", wintypes.LONG), ("bottom", wintypes.LONG)]

    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    user32.SendInput.restype = wintypes.UINT
    user32.GetCursorPos.argtypes = (ctypes.POINTER(wintypes.POINT),)
    user32.SetCursorPos.argtypes = (ctypes.c_int, ctypes.c_int)
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = (WNDENUMPROC, wintypes.LPARAM)
    user32.IsWindowVisible.argtypes = (wintypes.HWND,)
    user32.GetWindowTextLengthW.argtypes = (wintypes.HWND,)
    user32.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user32.GetWindowRect.argtypes = (wintypes.HWND, ctypes.POINTER(RECT))
    user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))

    VK = {
        "backspace": 0x08, "tab": 0x09, "enter": 0x0D, "return": 0x0D,
        "shift": 0x10, "ctrl": 0x11, "control": 0x11, "alt": 0x12,
        "pause": 0x13, "capslock": 0x14, "escape": 0x1B, "esc": 0x1B,
        "space": 0x20, "pageup": 0x21, "pagedown": 0x22, "end": 0x23,
        "home": 0x24, "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
        "printscreen": 0x2C, "insert": 0x2D, "delete": 0x2E,
        "win": 0x5B, "meta": 0x5B, "command": 0x5B,
        "numlock": 0x90, "scrolllock": 0x91,
        "volume_mute": 0xAD, "volume_down": 0xAE, "volume_up": 0xAF,
        "media_next": 0xB0, "media_previous": 0xB1, "media_stop": 0xB2, "media_play_pause": 0xB3,
    }
    for index in range(1, 25):
        VK[f"f{index}"] = 0x6F + index
    for char in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789":
        VK[char.lower()] = ord(char)

    def send_inputs(inputs: list[INPUT]) -> None:
        array = (INPUT * len(inputs))(*inputs)
        sent = user32.SendInput(len(array), array, ctypes.sizeof(INPUT))
        if sent != len(array):
            raise ctypes.WinError(ctypes.get_last_error())

    def key_input(vk: int, up: bool = False) -> INPUT:
        flags = KEYEVENTF_KEYUP if up else 0
        return INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(wVk=vk, wScan=0, dwFlags=flags, time=0, dwExtraInfo=0))

    def unicode_input(unit: int, up: bool = False) -> INPUT:
        flags = KEYEVENTF_UNICODE | (KEYEVENTF_KEYUP if up else 0)
        return INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(wVk=0, wScan=unit, dwFlags=flags, time=0, dwExtraInfo=0))

    def key_code(name: str) -> int:
        normalized = name.strip().lower()
        if normalized in VK:
            return VK[normalized]
        if len(normalized) == 1:
            return ord(normalized.upper())
        fail(f"Unknown Windows key name: {name}")

    def get_cursor() -> dict[str, int]:
        point = wintypes.POINT()
        if not user32.GetCursorPos(ctypes.byref(point)):
            raise ctypes.WinError(ctypes.get_last_error())
        return {"x": int(point.x), "y": int(point.y)}

    def move_mouse(x: float, y: float, duration_ms: int = 0) -> dict[str, Any]:
        start = get_cursor()
        steps = max(1, min(1000, int(duration_ms / 10) if duration_ms else 1))
        for index in range(1, steps + 1):
            ratio = index / steps
            nx = round(start["x"] + (x - start["x"]) * ratio)
            ny = round(start["y"] + (y - start["y"]) * ratio)
            if not user32.SetCursorPos(nx, ny):
                raise ctypes.WinError(ctypes.get_last_error())
            if duration_ms:
                time.sleep(duration_ms / steps / 1000)
        return get_cursor()

    BUTTON_FLAGS = {
        "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
        "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
    }

    def mouse_flag(flag: int) -> INPUT:
        return INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dx=0, dy=0, mouseData=0, dwFlags=flag, time=0, dwExtraInfo=0))

    def click(button: str = "left", clicks: int = 1, interval_ms: int = 0, x: float | None = None, y: float | None = None) -> dict[str, Any]:
        if x is not None and y is not None:
            move_mouse(x, y)
        down, up = BUTTON_FLAGS.get(button, BUTTON_FLAGS["left"])
        for index in range(clicks):
            send_inputs([mouse_flag(down), mouse_flag(up)])
            if interval_ms and index + 1 < clicks:
                time.sleep(interval_ms / 1000)
        return {"position": get_cursor(), "button": button, "clicks": clicks}

    def drag(from_x: float, from_y: float, to_x: float, to_y: float, button: str, duration_ms: int, steps: int) -> dict[str, Any]:
        move_mouse(from_x, from_y)
        down, up = BUTTON_FLAGS.get(button, BUTTON_FLAGS["left"])
        send_inputs([mouse_flag(down)])
        actual_steps = max(1, min(1000, steps or max(1, int(duration_ms / 10))))
        for index in range(1, actual_steps + 1):
            ratio = index / actual_steps
            user32.SetCursorPos(round(from_x + (to_x - from_x) * ratio), round(from_y + (to_y - from_y) * ratio))
            if duration_ms:
                time.sleep(duration_ms / actual_steps / 1000)
        send_inputs([mouse_flag(up)])
        return {"position": get_cursor(), "button": button}

    def type_text(text: str, interval_ms: int = 0) -> dict[str, Any]:
        units = text.encode("utf-16-le")
        count = 0
        for index in range(0, len(units), 2):
            unit = units[index] | (units[index + 1] << 8)
            send_inputs([unicode_input(unit), unicode_input(unit, True)])
            count += 1
            if interval_ms:
                time.sleep(interval_ms / 1000)
        return {"characters": len(text), "utf16Units": count}

    def press_key(name: str, presses: int = 1, interval_ms: int = 0) -> dict[str, Any]:
        code = key_code(name)
        for index in range(presses):
            send_inputs([key_input(code), key_input(code, True)])
            if interval_ms and index + 1 < presses:
                time.sleep(interval_ms / 1000)
        return {"key": name, "presses": presses}

    def hotkey(keys: list[str]) -> dict[str, Any]:
        codes = [key_code(key) for key in keys]
        send_inputs([key_input(code) for code in codes] + [key_input(code, True) for code in reversed(codes)])
        return {"keys": keys}

    def list_windows() -> list[dict[str, Any]]:
        windows: list[dict[str, Any]] = []

        @WNDENUMPROC
        def callback(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buffer = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buffer, length + 1)
            title = buffer.value
            if not title:
                return True
            rect = RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            windows.append({
                "id": int(hwnd),
                "title": title,
                "pid": int(pid.value),
                "bounds": {
                    "x": int(rect.left), "y": int(rect.top),
                    "width": int(rect.right - rect.left), "height": int(rect.bottom - rect.top),
                },
                "minimized": bool(user32.IsIconic(hwnd)),
                "maximized": bool(user32.IsZoomed(hwnd)),
            })
            return True

        user32.EnumWindows(callback, 0)
        return windows

    def find_window(window_id: Any = None, title: str | None = None, exact: bool = False) -> int:
        if window_id is not None:
            hwnd = int(window_id)
            if user32.IsWindow(hwnd):
                return hwnd
            fail(f"No window exists with id {window_id}")
        if not title:
            fail("window_id or title is required")
        needle = title.casefold()
        for item in list_windows():
            candidate = item["title"].casefold()
            if candidate == needle if exact else needle in candidate:
                return int(item["id"])
        fail(f"No window matched title: {title}")

    def focus_window(window_id: Any = None, title: str | None = None, exact: bool = False) -> dict[str, Any]:
        hwnd = find_window(window_id, title, exact)
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        return {"id": hwnd, "focused": True}

    def window_action(action: str, window_id: Any = None, title: str | None = None, exact: bool = False) -> dict[str, Any]:
        hwnd = find_window(window_id, title, exact)
        if action == "minimize":
            user32.ShowWindow(hwnd, SW_SHOWMINIMIZED)
        elif action == "maximize":
            user32.ShowWindow(hwnd, SW_SHOWMAXIMIZED)
        elif action == "restore":
            user32.ShowWindow(hwnd, SW_RESTORE)
        elif action == "close":
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        else:
            fail(f"Unknown window action: {action}")
        return {"id": hwnd, "action": action, "ok": True}

else:
    def _xdotool(*args: Any) -> str:
        executable = require("xdotool")
        result = run([executable, *map(str, args)])
        if result.returncode != 0:
            fail(result.stderr.strip() or f"xdotool exited with {result.returncode}")
        return result.stdout.strip()

    def get_cursor() -> dict[str, int]:
        if SYSTEM == "darwin":
            try:
                from Quartz import CGEventCreate, CGEventGetLocation  # type: ignore
                point = CGEventGetLocation(CGEventCreate(None))
                return {"x": round(point.x), "y": round(point.y)}
            except Exception as error:
                fail(f"Global cursor access on macOS requires PyObjC: {error}")
        output = _xdotool("getmouselocation", "--shell")
        values = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
        return {"x": int(values.get("X", 0)), "y": int(values.get("Y", 0))}

    def move_mouse(x: float, y: float, duration_ms: int = 0) -> dict[str, Any]:
        if SYSTEM == "darwin":
            try:
                from Quartz import CGEventCreateMouseEvent, CGEventPost, kCGEventMouseMoved, kCGHIDEventTap  # type: ignore
                start = get_cursor()
                steps = max(1, min(1000, int(duration_ms / 10) if duration_ms else 1))
                for index in range(1, steps + 1):
                    ratio = index / steps
                    point = (start["x"] + (x - start["x"]) * ratio, start["y"] + (y - start["y"]) * ratio)
                    CGEventPost(kCGHIDEventTap, CGEventCreateMouseEvent(None, kCGEventMouseMoved, point, 0))
                    if duration_ms:
                        time.sleep(duration_ms / steps / 1000)
                return get_cursor()
            except Exception as error:
                fail(f"Global mouse control on macOS requires PyObjC: {error}")
        if duration_ms:
            _xdotool("mousemove", "--sync", "--duration", duration_ms, round(x), round(y))
        else:
            _xdotool("mousemove", "--sync", round(x), round(y))
        return get_cursor()

    def click(button: str = "left", clicks: int = 1, interval_ms: int = 0, x: float | None = None, y: float | None = None) -> dict[str, Any]:
        if x is not None and y is not None:
            move_mouse(x, y)
        if SYSTEM == "darwin":
            try:
                from Quartz import (CGEventCreateMouseEvent, CGEventPost, kCGEventLeftMouseDown,
                                    kCGEventLeftMouseUp, kCGEventRightMouseDown, kCGEventRightMouseUp,
                                    kCGEventOtherMouseDown, kCGEventOtherMouseUp, kCGHIDEventTap)  # type: ignore
                point = get_cursor()
                mapping = {
                    "left": (kCGEventLeftMouseDown, kCGEventLeftMouseUp, 0),
                    "right": (kCGEventRightMouseDown, kCGEventRightMouseUp, 1),
                    "middle": (kCGEventOtherMouseDown, kCGEventOtherMouseUp, 2),
                }
                down, up, number = mapping.get(button, mapping["left"])
                for index in range(clicks):
                    CGEventPost(kCGHIDEventTap, CGEventCreateMouseEvent(None, down, (point["x"], point["y"]), number))
                    CGEventPost(kCGHIDEventTap, CGEventCreateMouseEvent(None, up, (point["x"], point["y"]), number))
                    if interval_ms and index + 1 < clicks:
                        time.sleep(interval_ms / 1000)
                return {"position": point, "button": button, "clicks": clicks}
            except Exception as error:
                fail(f"Global click control on macOS requires PyObjC: {error}")
        button_number = {"left": 1, "middle": 2, "right": 3}.get(button, 1)
        _xdotool("click", "--repeat", clicks, "--delay", interval_ms, button_number)
        return {"position": get_cursor(), "button": button, "clicks": clicks}

    def drag(from_x: float, from_y: float, to_x: float, to_y: float, button: str, duration_ms: int, steps: int) -> dict[str, Any]:
        if SYSTEM == "darwin":
            fail("Use desktop_execute_python with Quartz for custom macOS drag sequences")
        button_number = {"left": 1, "middle": 2, "right": 3}.get(button, 1)
        _xdotool("mousemove", "--sync", round(from_x), round(from_y))
        _xdotool("mousedown", button_number)
        actual_steps = max(1, min(1000, steps or max(1, int(duration_ms / 10))))
        for index in range(1, actual_steps + 1):
            ratio = index / actual_steps
            _xdotool("mousemove", round(from_x + (to_x - from_x) * ratio), round(from_y + (to_y - from_y) * ratio))
            if duration_ms:
                time.sleep(duration_ms / actual_steps / 1000)
        _xdotool("mouseup", button_number)
        return {"position": get_cursor(), "button": button}

    def type_text(text: str, interval_ms: int = 0) -> dict[str, Any]:
        if SYSTEM == "darwin":
            script = 'tell application "System Events" to keystroke ' + json.dumps(text)
            result = run(["osascript", "-e", script])
            if result.returncode != 0:
                fail(result.stderr.strip())
        else:
            _xdotool("type", "--delay", interval_ms, "--clearmodifiers", text)
        return {"characters": len(text)}

    KEY_ALIASES = {"ctrl": "ctrl", "control": "ctrl", "alt": "alt", "shift": "shift", "meta": "super", "win": "super", "command": "super", "enter": "Return", "escape": "Escape", "esc": "Escape", "space": "space"}

    def press_key(name: str, presses: int = 1, interval_ms: int = 0) -> dict[str, Any]:
        if SYSTEM == "darwin":
            fail("Use desktop_hotkey or desktop_type_text for macOS keyboard control")
        key = KEY_ALIASES.get(name.lower(), name)
        _xdotool("key", "--repeat", presses, "--delay", interval_ms, "--clearmodifiers", key)
        return {"key": name, "presses": presses}

    def hotkey(keys: list[str]) -> dict[str, Any]:
        if SYSTEM == "darwin":
            modifiers = []
            key = keys[-1]
            for item in keys[:-1]:
                normalized = item.lower()
                modifiers.append({"ctrl": "control down", "control": "control down", "alt": "option down", "shift": "shift down", "meta": "command down", "command": "command down"}.get(normalized, normalized + " down"))
            using = " using {" + ", ".join(modifiers) + "}" if modifiers else ""
            script = f'tell application "System Events" to keystroke {json.dumps(key)}{using}'
            result = run(["osascript", "-e", script])
            if result.returncode != 0:
                fail(result.stderr.strip())
        else:
            chord = "+".join(KEY_ALIASES.get(key.lower(), key) for key in keys)
            _xdotool("key", "--clearmodifiers", chord)
        return {"keys": keys}

    def list_windows() -> list[dict[str, Any]]:
        if SYSTEM == "darwin":
            script = 'tell application "System Events" to get {name, unix id} of every application process whose background only is false'
            result = run(["osascript", "-e", script])
            if result.returncode != 0:
                fail(result.stderr.strip())
            return [{"id": None, "title": result.stdout.strip(), "note": "macOS application process summary"}]
        executable = require("wmctrl")
        result = run([executable, "-lpG"])
        if result.returncode != 0:
            fail(result.stderr.strip())
        windows = []
        for line in result.stdout.splitlines():
            parts = line.split(None, 8)
            if len(parts) < 9:
                continue
            wid, desktop, pid, x, y, width, height, host, title = parts
            windows.append({"id": wid, "desktop": desktop, "pid": int(pid), "bounds": {"x": int(x), "y": int(y), "width": int(width), "height": int(height)}, "host": host, "title": title})
        return windows

    def find_window(window_id: Any = None, title: str | None = None, exact: bool = False) -> Any:
        if window_id is not None:
            return window_id
        if not title:
            fail("window_id or title is required")
        needle = title.casefold()
        for item in list_windows():
            candidate = str(item.get("title", "")).casefold()
            if candidate == needle if exact else needle in candidate:
                return item.get("id") or item.get("pid")
        fail(f"No window matched title: {title}")

    def focus_window(window_id: Any = None, title: str | None = None, exact: bool = False) -> dict[str, Any]:
        target = find_window(window_id, title, exact)
        if SYSTEM == "darwin":
            script = f'tell application "System Events" to set frontmost of first application process whose unix id is {int(target)} to true'
            result = run(["osascript", "-e", script])
            if result.returncode != 0:
                fail(result.stderr.strip())
        else:
            executable = require("wmctrl")
            result = run([executable, "-ia", str(target)])
            if result.returncode != 0:
                fail(result.stderr.strip())
        return {"id": target, "focused": True}

    def window_action(action: str, window_id: Any = None, title: str | None = None, exact: bool = False) -> dict[str, Any]:
        target = find_window(window_id, title, exact)
        if SYSTEM == "darwin":
            fail("macOS window actions require Accessibility automation; use python_execute with PyObjC for custom control")
        executable = require("wmctrl")
        if action == "close":
            command = [executable, "-ic", str(target)]
        elif action == "minimize":
            command = [executable, "-ir", str(target), "-b", "add,hidden"]
        elif action == "maximize":
            command = [executable, "-ir", str(target), "-b", "add,maximized_vert,maximized_horz"]
        elif action == "restore":
            command = [executable, "-ir", str(target), "-b", "remove,hidden,maximized_vert,maximized_horz"]
        else:
            fail(f"Unknown window action: {action}")
        result = run(command)
        if result.returncode != 0:
            fail(result.stderr.strip())
        return {"id": target, "action": action, "ok": True}


def dispatch(request: dict[str, Any]) -> Any:
    action = request.get("action")
    args = request.get("arguments") or {}
    if action == "get_cursor":
        return get_cursor()
    if action == "move_mouse":
        return move_mouse(float(args["x"]), float(args["y"]), int(args.get("duration_ms", 0)))
    if action == "click":
        return click(str(args.get("button", "left")), int(args.get("clicks", 1)), int(args.get("interval_ms", 0)), args.get("x"), args.get("y"))
    if action == "drag":
        return drag(float(args["from_x"]), float(args["from_y"]), float(args["to_x"]), float(args["to_y"]), str(args.get("button", "left")), int(args.get("duration_ms", 300)), int(args.get("steps", 30)))
    if action == "type_text":
        return type_text(str(args.get("text", "")), int(args.get("interval_ms", 0)))
    if action == "press_key":
        return press_key(str(args["key"]), int(args.get("presses", 1)), int(args.get("interval_ms", 0)))
    if action == "hotkey":
        return hotkey([str(item) for item in args.get("keys", [])])
    if action == "list_windows":
        return {"windows": list_windows()}
    if action == "focus_window":
        return focus_window(args.get("window_id"), args.get("title"), bool(args.get("exact", False)))
    if action == "window_action":
        return window_action(str(args["action"]), args.get("window_id"), args.get("title"), bool(args.get("exact", False)))
    fail(f"Unknown desktop action: {action}")


def main() -> int:
    try:
        request = json.loads(sys.stdin.read() or "{}")
        result = dispatch(request)
        print(json.dumps({"ok": True, "platform": SYSTEM, "result": result}, ensure_ascii=False, default=repr))
        return 0
    except BaseException as error:
        import traceback
        print(json.dumps({"ok": False, "platform": SYSTEM, "error": {"name": type(error).__name__, "message": str(error), "traceback": traceback.format_exc()}}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
