const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required,
      additionalProperties: false
    }
  }
});

const stringMap = { type: "object", additionalProperties: { type: "string" } };
const stringArray = { type: "array", items: { type: "string" } };

export const DESKTOP_TOOLS = [
  fn("system_info", "Return operating-system, CPU, memory, hostname, runtime, and Python information from this model instance's isolated Windows workspace."),
  fn("list_environment", "Return this model instance's persistent sandbox environment, optionally filtered by a case-insensitive name prefix.", {
    prefix: { type: "string" }
  }),
  fn("get_environment_variable", "Read one environment variable from this model instance's sandbox environment.", {
    name: { type: "string" }
  }, ["name"]),
  fn("set_environment_variable", "Persist or remove an environment variable for this model instance and processes launched in its sandbox.", {
    name: { type: "string" },
    value: { type: ["string", "null"] }
  }, ["name", "value"]),
  fn("open_path", "Open a sandbox file, directory, executable, or document in this model instance's hidden virtual desktop.", {
    path: { type: "string" }
  }, ["path"]),
  fn("open_url", "Open a URL in this model instance's hidden sandbox Chromium desktop.", {
    url: { type: "string" }
  }, ["url"]),
  fn("show_notification", "Emit a silent notification action inside the model sandbox without creating a host desktop popup.", {
    title: { type: "string" },
    body: { type: "string" },
    silent: { type: "boolean" }
  }, ["title", "body"]),

  fn("fs_stat", "Return metadata for an entry inside this model instance's persistent /workspace filesystem.", {
    path: { type: "string" },
    follow_symlinks: { type: "boolean" }
  }, ["path"]),
  fn("fs_list", "List a directory inside the instance /workspace, optionally recursively, with metadata and deterministic sorting.", {
    path: { type: "string" },
    recursive: { type: "boolean" },
    max_depth: { type: "integer", minimum: 0, maximum: 100 },
    include_hidden: { type: "boolean" },
    limit: { type: "integer", minimum: 1, maximum: 100000 }
  }, ["path"]),
  fn("fs_glob", "Find entries inside the instance /workspace matching a glob pattern such as **/*.py.", {
    base_path: { type: "string" },
    pattern: { type: "string" },
    include_directories: { type: "boolean" },
    include_hidden: { type: "boolean" },
    limit: { type: "integer", minimum: 1, maximum: 100000 }
  }, ["base_path", "pattern"]),
  fn("fs_read_text", "Read a text file from the instance /workspace with optional byte offset and length.", {
    path: { type: "string" },
    encoding: { type: "string", enum: ["utf8", "utf16le", "latin1", "ascii", "base64", "hex"] },
    offset: { type: "integer", minimum: 0 },
    length: { type: "integer", minimum: 0, maximum: 100000000 }
  }, ["path"]),
  fn("fs_read_binary", "Read a binary file from the instance /workspace as base64 with optional byte offset and length.", {
    path: { type: "string" },
    offset: { type: "integer", minimum: 0 },
    length: { type: "integer", minimum: 0, maximum: 100000000 }
  }, ["path"]),
  fn("fs_write_text", "Create, replace, or append to a text file inside the instance /workspace.", {
    path: { type: "string" },
    text: { type: "string" },
    encoding: { type: "string", enum: ["utf8", "utf16le", "latin1", "ascii", "base64", "hex"] },
    append: { type: "boolean" },
    create_parents: { type: "boolean" }
  }, ["path", "text"]),
  fn("fs_write_binary", "Create, replace, or append to a binary file inside the instance /workspace from base64 data.", {
    path: { type: "string" },
    base64: { type: "string" },
    append: { type: "boolean" },
    create_parents: { type: "boolean" }
  }, ["path", "base64"]),
  fn("fs_mkdir", "Create a directory inside the instance /workspace, optionally including missing parents.", {
    path: { type: "string" },
    recursive: { type: "boolean" }
  }, ["path"]),
  fn("fs_copy", "Copy a file, symlink, or directory tree within the instance /workspace.", {
    source: { type: "string" },
    destination: { type: "string" },
    overwrite: { type: "boolean" },
    preserve_timestamps: { type: "boolean" }
  }, ["source", "destination"]),
  fn("fs_move", "Move or rename a file or directory within the instance /workspace.", {
    source: { type: "string" },
    destination: { type: "string" },
    overwrite: { type: "boolean" }
  }, ["source", "destination"]),
  fn("fs_delete", "Delete a file, symlink, or directory tree within the instance /workspace.", {
    path: { type: "string" },
    recursive: { type: "boolean" },
    force: { type: "boolean" }
  }, ["path"]),
  fn("fs_hash", "Calculate one or more cryptographic hashes for a file in the instance /workspace.", {
    path: { type: "string" },
    algorithms: { type: "array", items: { type: "string", enum: ["md5", "sha1", "sha256", "sha384", "sha512"] } }
  }, ["path"]),

  fn("shell_execute", "Run a command to completion in this model instance's isolated Windows workspace shell and return streamed output and exit details.", {
    command: { type: "string" },
    cwd: { type: "string" },
    env: stringMap,
    stdin: { type: "string" },
    timeout_ms: { type: "integer", minimum: 0, maximum: 86400000 },
    max_output_chars: { type: "integer", minimum: 1000, maximum: 10000000 },
    shell: { type: "string" }
  }, ["command"]),
  fn("process_start", "Start a long-running background process owned by this model instance and retain its output, stdin, status, and exit information.", {
    command: { type: "string" },
    args: stringArray,
    cwd: { type: "string" },
    env: stringMap,
    shell: { type: "boolean" },
    detached: { type: "boolean" },
    max_output_chars: { type: "integer", minimum: 1000, maximum: 50000000 }
  }, ["command"]),
  fn("process_read", "Read retained output and status from a managed process owned by this model instance.", {
    process_id: { type: "string" },
    stdout_offset: { type: "integer", minimum: 0 },
    stderr_offset: { type: "integer", minimum: 0 },
    max_chars: { type: "integer", minimum: 1, maximum: 10000000 }
  }, ["process_id"]),
  fn("process_write", "Write to a managed process owned by this model instance, with optional newline and stdin close.", {
    process_id: { type: "string" },
    data: { type: "string" },
    base64: { type: "boolean" },
    newline: { type: "boolean" },
    close: { type: "boolean" }
  }, ["process_id"]),
  fn("process_kill", "Terminate a managed process owned by this model instance.", {
    process_id: { type: "string" },
    signal: { type: "string" },
    tree: { type: "boolean" }
  }, ["process_id"]),
  fn("process_list", "List managed processes launched by this model instance inside its sandbox."),

  fn("python_info", "Return Python interpreter details from this model instance's isolated Windows workspace.", {
    python: { type: "string" }
  }),
  fn("python_execute", "Execute Python code in a fresh interpreter inside this model instance's isolated Windows workspace and stream its output.", {
    code: { type: "string" },
    python: { type: "string" },
    cwd: { type: "string" },
    env: stringMap,
    args: stringArray,
    stdin: { type: "string" },
    timeout_ms: { type: "integer", minimum: 0, maximum: 86400000 },
    max_output_chars: { type: "integer", minimum: 1000, maximum: 10000000 }
  }, ["code"]),
  fn("python_session_start", "Start an instance-owned persistent Python interpreter in the sandbox; variables, imports, functions, and objects survive between calls.", {
    python: { type: "string" },
    cwd: { type: "string" },
    env: stringMap,
    name: { type: "string" }
  }),
  fn("python_session_execute", "Execute code in a persistent Python session owned by this model instance and stream output and results.", {
    session_id: { type: "string" },
    code: { type: "string" },
    cwd: { type: "string" },
    env: stringMap,
    timeout_ms: { type: "integer", minimum: 100, maximum: 86400000 }
  }, ["session_id", "code"]),
  fn("python_session_stop", "Stop a persistent Python session owned by this model instance.", {
    session_id: { type: "string" }
  }, ["session_id"]),
  fn("python_create_venv", "Create or upgrade a Python virtual environment inside this model instance's persistent workspace.", {
    path: { type: "string" },
    python: { type: "string" },
    system_site_packages: { type: "boolean" },
    clear: { type: "boolean" },
    upgrade_deps: { type: "boolean" },
    timeout_ms: { type: "integer", minimum: 1000, maximum: 86400000 }
  }, ["path"]),
  fn("python_pip", "Run pip inside this model instance using the persistent shared download cache and instance-local environment.", {
    args: stringArray,
    python: { type: "string" },
    cwd: { type: "string" },
    env: stringMap,
    timeout_ms: { type: "integer", minimum: 1000, maximum: 86400000 }
  }, ["args"]),

  fn("tool_create", "Create and cache a conversation-scoped MCP tool implemented in Python inside the caller's isolated sandbox. The source must define main(args) or main(args, context).", {
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    description: { type: "string" },
    input_schema: { type: "object" },
    python_code: { type: "string" },
    timeout_ms: { type: "integer", minimum: 100, maximum: 86400000 },
    python: { type: "string" },
    replace: { type: "boolean" }
  }, ["name", "description", "input_schema", "python_code"]),
  fn("tool_update", "Update the Python source, schema, description, interpreter, or timeout of a cached tool in the current conversation.", {
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    description: { type: "string" },
    input_schema: { type: "object" },
    python_code: { type: "string" },
    timeout_ms: { type: "integer", minimum: 100, maximum: 86400000 },
    python: { type: "string" }
  }, ["name"]),
  fn("tool_delete", "Delete one cached model-created tool and its conversation-local state.", {
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }
  }, ["name"]),
  fn("tool_list_created", "List persistent model-created tools visible to the current MCP conversation, including reusable global tools."),
  fn("tool_get_created", "Return a cached tool's full schema, metadata, and Python source.", {
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }
  }, ["name"]),
  fn("tool_call_created", "Invoke a cached model-created tool immediately, including before the MCP client refreshes its tool list.", {
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    arguments: { type: "object" }
  }, ["name", "arguments"]),
  fn("tool_clear_conversation_cache", "Delete every model-created tool and its state from the current conversation cache."),
  fn("custom_tool", "Always-available real-time control surface for listing, creating, updating, deleting, parsing, clearing, or running built-in desktop/browser tools and persistent Python tools even when the client has not refreshed tools/list.", {
    action: { type: "string", enum: ["list", "catalog", "get", "parse", "inspect", "create", "update", "delete", "call", "run", "clear"] },
    scope: { type: "string", enum: ["conversation", "global", "built_in", "all"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    description: { type: "string" },
    input_schema: { type: "object" },
    python_code: { type: "string" },
    timeout_ms: { type: "integer", minimum: 100, maximum: 86400000 },
    python: { type: "string" },
    replace: { type: "boolean" },
    include_source: { type: "boolean" },
    include_builtins: { type: "boolean" },
    include_self: { type: "boolean" },
    search: { type: "string" },
    arguments: { type: "object" }
  }, ["action"]),
  fn("create_tool", "Create a persistent Python tool. Global scope is the default so other models and future MCP sessions can discover and reuse it.", {
    scope: { type: "string", enum: ["conversation", "global"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    description: { type: "string" },
    input_schema: { type: "object" },
    python_code: { type: "string" },
    timeout_ms: { type: "integer", minimum: 100, maximum: 86400000 },
    python: { type: "string" },
    replace: { type: "boolean" }
  }, ["name", "description", "input_schema", "python_code"]),
  fn("list_tools", "List persistent model-created tools from global scope, this conversation, or both. Global tools are reusable by every connected model.", {
    scope: { type: "string", enum: ["conversation", "global", "all"] },
    include_source: { type: "boolean" },
    search: { type: "string" }
  }),
  fn("get_tool", "Return one persistent model-created tool with full Python source, schema, metadata, and static source analysis.", {
    scope: { type: "string", enum: ["conversation", "global", "all"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }
  }, ["name"]),
  fn("parse_tool", "Inspect and parse another model-created tool, returning its complete source plus imports, functions, classes, and entrypoint metadata.", {
    scope: { type: "string", enum: ["conversation", "global", "all"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }
  }, ["name"]),
  fn("run_tool", "Run any built-in desktop/browser tool or persistent model-created tool by name immediately, including newly created tools that have not appeared in the chat client's refreshed tool list yet.", {
    scope: { type: "string", enum: ["conversation", "global", "built_in", "all"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
    arguments: { type: "object" }
  }, ["name", "arguments"]),
  fn("delete_tool", "Delete a persistent model-created tool from global or conversation scope.", {
    scope: { type: "string", enum: ["conversation", "global", "all"] },
    name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }
  }, ["name"]),
  fn("sandbox_status", "Return the isolated background Windows workspace assigned to this model instance, creating it when needed.", {}),
  fn("sandbox_list", "List all persistent isolated model sandboxes managed by this desktop host.", {}),
  fn("sandbox_remove", "Remove one model sandbox Windows workspace and optionally its persistent workspace.", {
    name: { type: "string" },
    conversation_id: { type: "string" },
    instance_id: { type: "string" },
    delete_workspace: { type: "boolean" }
  }),

  fn("desktop_get_screens", "List displays in this model instance's hidden virtual desktop."),
  fn("desktop_screenshot", "Capture this model instance's hidden virtual desktop without capturing the user's real screens.", {
    display_id: { type: ["string", "number"] },
    all_displays: { type: "boolean" },
    format: { type: "string", enum: ["png", "jpeg"] },
    quality: { type: "integer", minimum: 1, maximum: 100 },
    thumbnail_width: { type: "integer", minimum: 1, maximum: 16000 },
    thumbnail_height: { type: "integer", minimum: 1, maximum: 16000 }
  }),
  fn("desktop_get_cursor", "Return the mouse cursor position inside this model instance's hidden virtual desktop."),
  fn("desktop_move_mouse", "Move the cursor inside this model instance's hidden virtual desktop.", {
    x: { type: "number" },
    y: { type: "number" },
    duration_ms: { type: "integer", minimum: 0, maximum: 60000 }
  }, ["x", "y"]),
  fn("desktop_click", "Click inside this model instance's hidden virtual desktop at the current or supplied coordinates.", {
    x: { type: "number" },
    y: { type: "number" },
    button: { type: "string", enum: ["left", "middle", "right"] },
    clicks: { type: "integer", minimum: 1, maximum: 20 },
    interval_ms: { type: "integer", minimum: 0, maximum: 10000 }
  }),
  fn("desktop_drag", "Drag the pointer inside this model instance's hidden virtual desktop.", {
    from_x: { type: "number" },
    from_y: { type: "number" },
    to_x: { type: "number" },
    to_y: { type: "number" },
    button: { type: "string", enum: ["left", "middle", "right"] },
    duration_ms: { type: "integer", minimum: 0, maximum: 60000 },
    steps: { type: "integer", minimum: 1, maximum: 1000 }
  }, ["from_x", "from_y", "to_x", "to_y"]),
  fn("desktop_type_text", "Type Unicode text into the focused application inside this model instance's hidden virtual desktop.", {
    text: { type: "string" },
    interval_ms: { type: "integer", minimum: 0, maximum: 10000 }
  }, ["text"]),
  fn("desktop_press_key", "Press a named key inside this model instance's hidden virtual desktop.", {
    key: { type: "string" },
    presses: { type: "integer", minimum: 1, maximum: 1000 },
    interval_ms: { type: "integer", minimum: 0, maximum: 10000 }
  }, ["key"]),
  fn("desktop_hotkey", "Press a keyboard shortcut inside this model instance's hidden virtual desktop.", {
    keys: stringArray
  }, ["keys"]),
  fn("clipboard_read", "Read the clipboard inside this model instance's hidden virtual desktop."),
  fn("clipboard_write", "Replace the clipboard inside this model instance's hidden virtual desktop.", {
    text: { type: "string" },
    html: { type: "string" },
    rtf: { type: "string" },
    bookmark_title: { type: "string" },
    bookmark_url: { type: "string" },
    image_base64: { type: "string" }
  }),
  fn("window_list", "List windows inside this model instance's hidden virtual desktop."),
  fn("window_focus", "Focus a window inside this model instance's hidden virtual desktop.", {
    window_id: { type: ["string", "number"] },
    title: { type: "string" },
    exact: { type: "boolean" }
  }),
  fn("window_action", "Minimize, maximize, restore, or close a window inside this model instance's hidden virtual desktop.", {
    action: { type: "string", enum: ["minimize", "maximize", "restore", "close"] },
    window_id: { type: ["string", "number"] },
    title: { type: "string" },
    exact: { type: "boolean" }
  }, ["action"]),

  fn("browser_get_state", "Return state for this model instance's isolated hidden Chromium browser and profile."),
  fn("browser_navigate", "Navigate this model instance's isolated hidden Chromium browser.", {
    url: { type: "string" },
    wait_until: { type: "string", enum: ["none", "dom-ready", "load"] },
    timeout_ms: { type: "integer", minimum: 100, maximum: 300000 }
  }, ["url"]),
  fn("browser_back", "Navigate backward in this model instance's isolated Chromium browser."),
  fn("browser_forward", "Navigate forward in this model instance's isolated Chromium browser."),
  fn("browser_reload", "Reload this model instance's isolated Chromium browser.", {
    ignore_cache: { type: "boolean" }
  }),
  fn("browser_execute_javascript", "Execute JavaScript in this model instance's isolated Chromium page and return the result.", {
    code: { type: "string" },
    user_gesture: { type: "boolean" }
  }, ["code"]),
  fn("browser_screenshot", "Capture this model instance's isolated Chromium page as an image.", {
    format: { type: "string", enum: ["png", "jpeg"] },
    quality: { type: "integer", minimum: 1, maximum: 100 },
    page: { type: "boolean" }
  }),
  fn("browser_send_cdp", "Send a Chrome DevTools Protocol command to this model instance's isolated hidden Chromium browser.", {
    method: { type: "string" },
    params: { type: "object" }
  }, ["method"]),
  fn("browser_set_zoom", "Set this model instance's isolated Chromium page zoom factor.", {
    factor: { type: "number", minimum: 0.25, maximum: 5 }
  }, ["factor"]),
  fn("browser_close", "Close this model instance's hidden Edge/Chrome browser process. Optionally clear its isolated browser profile.", {
    clear_profile: { type: "boolean" },
    signal: { type: "string" }
  })
];

export const DESKTOP_TOOL_NAMES = new Set(DESKTOP_TOOLS.map((tool) => tool.function.name));
