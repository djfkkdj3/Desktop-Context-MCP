// Generated from desktop/core/tool-definitions.mjs. Do not edit by hand.
export const DESKTOP_TOOL_DEFINITIONS = [
  {
    "name": "system_info",
    "description": "Return operating-system, CPU, memory, hostname, runtime, and Python information from this model instance's isolated Windows workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "list_environment",
    "description": "Return this model instance's persistent sandbox environment, optionally filtered by a case-insensitive name prefix.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "prefix": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "get_environment_variable",
    "description": "Read one environment variable from this model instance's sandbox environment.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "set_environment_variable",
    "description": "Persist or remove an environment variable for this model instance and processes launched in its sandbox.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "value": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "required": [
        "name",
        "value"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "open_path",
    "description": "Open a sandbox file, directory, executable, or document in this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "open_url",
    "description": "Open a URL in this model instance's hidden sandbox Chromium desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string"
        }
      },
      "required": [
        "url"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "show_notification",
    "description": "Emit a silent notification action inside the model sandbox without creating a host desktop popup.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string"
        },
        "body": {
          "type": "string"
        },
        "silent": {
          "type": "boolean"
        }
      },
      "required": [
        "title",
        "body"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_stat",
    "description": "Return metadata for an entry inside this model instance's persistent /workspace filesystem.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "follow_symlinks": {
          "type": "boolean"
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_list",
    "description": "List a directory inside the instance /workspace, optionally recursively, with metadata and deterministic sorting.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "recursive": {
          "type": "boolean"
        },
        "max_depth": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100
        },
        "include_hidden": {
          "type": "boolean"
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_glob",
    "description": "Find entries inside the instance /workspace matching a glob pattern such as **/*.py.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "base_path": {
          "type": "string"
        },
        "pattern": {
          "type": "string"
        },
        "include_directories": {
          "type": "boolean"
        },
        "include_hidden": {
          "type": "boolean"
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100000
        }
      },
      "required": [
        "base_path",
        "pattern"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_read_text",
    "description": "Read a text file from the instance /workspace with optional byte offset and length.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "encoding": {
          "type": "string",
          "enum": [
            "utf8",
            "utf16le",
            "latin1",
            "ascii",
            "base64",
            "hex"
          ]
        },
        "offset": {
          "type": "integer",
          "minimum": 0
        },
        "length": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100000000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_read_binary",
    "description": "Read a binary file from the instance /workspace as base64 with optional byte offset and length.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "offset": {
          "type": "integer",
          "minimum": 0
        },
        "length": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100000000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_write_text",
    "description": "Create, replace, or append to a text file inside the instance /workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "text": {
          "type": "string"
        },
        "encoding": {
          "type": "string",
          "enum": [
            "utf8",
            "utf16le",
            "latin1",
            "ascii",
            "base64",
            "hex"
          ]
        },
        "append": {
          "type": "boolean"
        },
        "create_parents": {
          "type": "boolean"
        }
      },
      "required": [
        "path",
        "text"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_write_binary",
    "description": "Create, replace, or append to a binary file inside the instance /workspace from base64 data.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "base64": {
          "type": "string"
        },
        "append": {
          "type": "boolean"
        },
        "create_parents": {
          "type": "boolean"
        }
      },
      "required": [
        "path",
        "base64"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_mkdir",
    "description": "Create a directory inside the instance /workspace, optionally including missing parents.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "recursive": {
          "type": "boolean"
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_copy",
    "description": "Copy a file, symlink, or directory tree within the instance /workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source": {
          "type": "string"
        },
        "destination": {
          "type": "string"
        },
        "overwrite": {
          "type": "boolean"
        },
        "preserve_timestamps": {
          "type": "boolean"
        }
      },
      "required": [
        "source",
        "destination"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_move",
    "description": "Move or rename a file or directory within the instance /workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source": {
          "type": "string"
        },
        "destination": {
          "type": "string"
        },
        "overwrite": {
          "type": "boolean"
        }
      },
      "required": [
        "source",
        "destination"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_delete",
    "description": "Delete a file, symlink, or directory tree within the instance /workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "recursive": {
          "type": "boolean"
        },
        "force": {
          "type": "boolean"
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "fs_hash",
    "description": "Calculate one or more cryptographic hashes for a file in the instance /workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "algorithms": {
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "md5",
              "sha1",
              "sha256",
              "sha384",
              "sha512"
            ]
          }
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "shell_execute",
    "description": "Run a command to completion in this model instance's isolated Windows workspace shell and return streamed output and exit details.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "command": {
          "type": "string"
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "stdin": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 86400000
        },
        "max_output_chars": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 10000000
        },
        "shell": {
          "type": "string"
        }
      },
      "required": [
        "command"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "process_start",
    "description": "Start a long-running background process owned by this model instance and retain its output, stdin, status, and exit information.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "command": {
          "type": "string"
        },
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "shell": {
          "type": "boolean"
        },
        "detached": {
          "type": "boolean"
        },
        "max_output_chars": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 50000000
        }
      },
      "required": [
        "command"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "process_read",
    "description": "Read retained output and status from a managed process owned by this model instance.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "process_id": {
          "type": "string"
        },
        "stdout_offset": {
          "type": "integer",
          "minimum": 0
        },
        "stderr_offset": {
          "type": "integer",
          "minimum": 0
        },
        "max_chars": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10000000
        }
      },
      "required": [
        "process_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "process_write",
    "description": "Write to a managed process owned by this model instance, with optional newline and stdin close.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "process_id": {
          "type": "string"
        },
        "data": {
          "type": "string"
        },
        "base64": {
          "type": "boolean"
        },
        "newline": {
          "type": "boolean"
        },
        "close": {
          "type": "boolean"
        }
      },
      "required": [
        "process_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "process_kill",
    "description": "Terminate a managed process owned by this model instance.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "process_id": {
          "type": "string"
        },
        "signal": {
          "type": "string"
        },
        "tree": {
          "type": "boolean"
        }
      },
      "required": [
        "process_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "process_list",
    "description": "List managed processes launched by this model instance inside its sandbox.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "python_info",
    "description": "Return Python interpreter details from this model instance's isolated Windows workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "python": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "python_execute",
    "description": "Execute Python code in a fresh interpreter inside this model instance's isolated Windows workspace and stream its output.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "python": {
          "type": "string"
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "stdin": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 86400000
        },
        "max_output_chars": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 10000000
        }
      },
      "required": [
        "code"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "python_session_start",
    "description": "Start an instance-owned persistent Python interpreter in the sandbox; variables, imports, functions, and objects survive between calls.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "python": {
          "type": "string"
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "name": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "python_session_execute",
    "description": "Execute code in a persistent Python session owned by this model instance and stream output and results.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "session_id": {
          "type": "string"
        },
        "code": {
          "type": "string"
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 86400000
        }
      },
      "required": [
        "session_id",
        "code"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "python_session_stop",
    "description": "Stop a persistent Python session owned by this model instance.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "session_id": {
          "type": "string"
        }
      },
      "required": [
        "session_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "python_create_venv",
    "description": "Create or upgrade a Python virtual environment inside this model instance's persistent workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string"
        },
        "python": {
          "type": "string"
        },
        "system_site_packages": {
          "type": "boolean"
        },
        "clear": {
          "type": "boolean"
        },
        "upgrade_deps": {
          "type": "boolean"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 86400000
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "python_pip",
    "description": "Run pip inside this model instance using the persistent shared download cache and instance-local environment.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "args": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "python": {
          "type": "string"
        },
        "cwd": {
          "type": "string"
        },
        "env": {
          "type": "object",
          "additionalProperties": {
            "type": "string"
          }
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 1000,
          "maximum": 86400000
        }
      },
      "required": [
        "args"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_create",
    "description": "Create and cache a conversation-scoped MCP tool implemented in Python inside the caller's isolated sandbox. The source must define main(args) or main(args, context).",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "description": {
          "type": "string"
        },
        "input_schema": {
          "type": "object"
        },
        "python_code": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 86400000
        },
        "python": {
          "type": "string"
        },
        "replace": {
          "type": "boolean"
        }
      },
      "required": [
        "name",
        "description",
        "input_schema",
        "python_code"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_update",
    "description": "Update the Python source, schema, description, interpreter, or timeout of a cached tool in the current conversation.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "description": {
          "type": "string"
        },
        "input_schema": {
          "type": "object"
        },
        "python_code": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 86400000
        },
        "python": {
          "type": "string"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_delete",
    "description": "Delete one cached model-created tool and its conversation-local state.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_list_created",
    "description": "List persistent model-created tools visible to the current MCP conversation, including reusable global tools.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_get_created",
    "description": "Return a cached tool's full schema, metadata, and Python source.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_call_created",
    "description": "Invoke a cached model-created tool immediately, including before the MCP client refreshes its tool list.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "arguments": {
          "type": "object"
        }
      },
      "required": [
        "name",
        "arguments"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "tool_clear_conversation_cache",
    "description": "Delete every model-created tool and its state from the current conversation cache.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "custom_tool",
    "description": "Always-available real-time control surface for listing, creating, updating, deleting, parsing, clearing, or running built-in desktop/browser tools and persistent Python tools even when the client has not refreshed tools/list.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "enum": [
            "list",
            "catalog",
            "get",
            "parse",
            "inspect",
            "create",
            "update",
            "delete",
            "call",
            "run",
            "clear"
          ]
        },
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "built_in",
            "all"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "description": {
          "type": "string"
        },
        "input_schema": {
          "type": "object"
        },
        "python_code": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 86400000
        },
        "python": {
          "type": "string"
        },
        "replace": {
          "type": "boolean"
        },
        "include_source": {
          "type": "boolean"
        },
        "include_builtins": {
          "type": "boolean"
        },
        "include_self": {
          "type": "boolean"
        },
        "search": {
          "type": "string"
        },
        "arguments": {
          "type": "object"
        }
      },
      "required": [
        "action"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "create_tool",
    "description": "Create a persistent Python tool. Global scope is the default so other models and future MCP sessions can discover and reuse it.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "description": {
          "type": "string"
        },
        "input_schema": {
          "type": "object"
        },
        "python_code": {
          "type": "string"
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 86400000
        },
        "python": {
          "type": "string"
        },
        "replace": {
          "type": "boolean"
        }
      },
      "required": [
        "name",
        "description",
        "input_schema",
        "python_code"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "list_tools",
    "description": "List persistent model-created tools from global scope, this conversation, or both. Global tools are reusable by every connected model.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "all"
          ]
        },
        "include_source": {
          "type": "boolean"
        },
        "search": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "get_tool",
    "description": "Return one persistent model-created tool with full Python source, schema, metadata, and static source analysis.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "all"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "parse_tool",
    "description": "Inspect and parse another model-created tool, returning its complete source plus imports, functions, classes, and entrypoint metadata.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "all"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "run_tool",
    "description": "Run any built-in desktop/browser tool or persistent model-created tool by name immediately, including newly created tools that have not appeared in the chat client's refreshed tool list yet.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "built_in",
            "all"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        },
        "arguments": {
          "type": "object"
        }
      },
      "required": [
        "name",
        "arguments"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "delete_tool",
    "description": "Delete a persistent model-created tool from global or conversation scope.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "scope": {
          "type": "string",
          "enum": [
            "conversation",
            "global",
            "all"
          ]
        },
        "name": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$"
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "sandbox_status",
    "description": "Return the isolated background Windows workspace assigned to this model instance, creating it when needed.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "sandbox_list",
    "description": "List all persistent isolated model sandboxes managed by this desktop host.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "sandbox_remove",
    "description": "Remove one model sandbox Windows workspace and optionally its persistent workspace.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "conversation_id": {
          "type": "string"
        },
        "instance_id": {
          "type": "string"
        },
        "delete_workspace": {
          "type": "boolean"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_get_screens",
    "description": "List displays in this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_screenshot",
    "description": "Capture this model instance's hidden virtual desktop without capturing the user's real screens.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "display_id": {
          "type": [
            "string",
            "number"
          ]
        },
        "all_displays": {
          "type": "boolean"
        },
        "format": {
          "type": "string",
          "enum": [
            "png",
            "jpeg"
          ]
        },
        "quality": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        },
        "thumbnail_width": {
          "type": "integer",
          "minimum": 1,
          "maximum": 16000
        },
        "thumbnail_height": {
          "type": "integer",
          "minimum": 1,
          "maximum": 16000
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_get_cursor",
    "description": "Return the mouse cursor position inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_move_mouse",
    "description": "Move the cursor inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "duration_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 60000
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_click",
    "description": "Click inside this model instance's hidden virtual desktop at the current or supplied coordinates.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "button": {
          "type": "string",
          "enum": [
            "left",
            "middle",
            "right"
          ]
        },
        "clicks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 20
        },
        "interval_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 10000
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_drag",
    "description": "Drag the pointer inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "from_x": {
          "type": "number"
        },
        "from_y": {
          "type": "number"
        },
        "to_x": {
          "type": "number"
        },
        "to_y": {
          "type": "number"
        },
        "button": {
          "type": "string",
          "enum": [
            "left",
            "middle",
            "right"
          ]
        },
        "duration_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 60000
        },
        "steps": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000
        }
      },
      "required": [
        "from_x",
        "from_y",
        "to_x",
        "to_y"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_type_text",
    "description": "Type Unicode text into the focused application inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "interval_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 10000
        }
      },
      "required": [
        "text"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_press_key",
    "description": "Press a named key inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "presses": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000
        },
        "interval_ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 10000
        }
      },
      "required": [
        "key"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "desktop_hotkey",
    "description": "Press a keyboard shortcut inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "keys": {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      },
      "required": [
        "keys"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "clipboard_read",
    "description": "Read the clipboard inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "clipboard_write",
    "description": "Replace the clipboard inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "html": {
          "type": "string"
        },
        "rtf": {
          "type": "string"
        },
        "bookmark_title": {
          "type": "string"
        },
        "bookmark_url": {
          "type": "string"
        },
        "image_base64": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "window_list",
    "description": "List windows inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "window_focus",
    "description": "Focus a window inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "window_id": {
          "type": [
            "string",
            "number"
          ]
        },
        "title": {
          "type": "string"
        },
        "exact": {
          "type": "boolean"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "window_action",
    "description": "Minimize, maximize, restore, or close a window inside this model instance's hidden virtual desktop.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "enum": [
            "minimize",
            "maximize",
            "restore",
            "close"
          ]
        },
        "window_id": {
          "type": [
            "string",
            "number"
          ]
        },
        "title": {
          "type": "string"
        },
        "exact": {
          "type": "boolean"
        }
      },
      "required": [
        "action"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_get_state",
    "description": "Return state for this model instance's isolated hidden Chromium browser and profile.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_navigate",
    "description": "Navigate this model instance's isolated hidden Chromium browser.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string"
        },
        "wait_until": {
          "type": "string",
          "enum": [
            "none",
            "dom-ready",
            "load"
          ]
        },
        "timeout_ms": {
          "type": "integer",
          "minimum": 100,
          "maximum": 300000
        }
      },
      "required": [
        "url"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_back",
    "description": "Navigate backward in this model instance's isolated Chromium browser.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_forward",
    "description": "Navigate forward in this model instance's isolated Chromium browser.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_reload",
    "description": "Reload this model instance's isolated Chromium browser.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "ignore_cache": {
          "type": "boolean"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_execute_javascript",
    "description": "Execute JavaScript in this model instance's isolated Chromium page and return the result.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "user_gesture": {
          "type": "boolean"
        }
      },
      "required": [
        "code"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_screenshot",
    "description": "Capture this model instance's isolated Chromium page as an image.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "format": {
          "type": "string",
          "enum": [
            "png",
            "jpeg"
          ]
        },
        "quality": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        },
        "page": {
          "type": "boolean"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_send_cdp",
    "description": "Send a Chrome DevTools Protocol command to this model instance's isolated hidden Chromium browser.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "method": {
          "type": "string"
        },
        "params": {
          "type": "object"
        }
      },
      "required": [
        "method"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_set_zoom",
    "description": "Set this model instance's isolated Chromium page zoom factor.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "factor": {
          "type": "number",
          "minimum": 0.25,
          "maximum": 5
        }
      },
      "required": [
        "factor"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "browser_close",
    "description": "Close this model instance's hidden Edge/Chrome browser process. Optionally clear its isolated browser profile.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "clear_profile": {
          "type": "boolean"
        },
        "signal": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    }
  }
] as const;

export type DesktopToolName = typeof DESKTOP_TOOL_DEFINITIONS[number]["name"];
