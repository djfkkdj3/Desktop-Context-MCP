export const TOOL_ALIASES = Object.freeze({
  connection_status: "desktop_connection_status",
  async_status: "task_status",
  async_read: "task_read",
  async_result: "task_result",
  async_cancel: "task_cancel",
  async_list: "task_list",

  host_info: "system_info",
  env_list: "list_environment",
  env_get: "get_environment_variable",
  env_set: "set_environment_variable",
  path_open: "open_path",
  web_open: "open_url",
  note_send: "show_notification",

  file_stat: "fs_stat",
  file_list: "fs_list",
  file_find: "fs_glob",
  text_read: "fs_read_text",
  bytes_read: "fs_read_binary",
  text_write: "fs_write_text",
  bytes_write: "fs_write_binary",
  dir_make: "fs_mkdir",
  file_copy: "fs_copy",
  file_move: "fs_move",
  file_delete: "fs_delete",
  file_hash: "fs_hash",

  cmd_run: "shell_execute",
  job_start: "process_start",
  job_read: "process_read",
  job_write: "process_write",
  job_stop: "process_kill",
  job_list: "process_list",

  py_info: "python_info",
  py_run: "python_execute",
  py_session_start: "python_session_start",
  py_session_run: "python_session_execute",
  py_session_stop: "python_session_stop",
  py_env_make: "python_create_venv",
  py_package: "python_pip",

  conv_tool_create: "tool_create",
  conv_tool_update: "tool_update",
  conv_tool_delete: "tool_delete",
  conv_tool_list: "tool_list_created",
  conv_tool_get: "tool_get_created",
  conv_tool_run: "tool_call_created",
  conv_tool_clear: "tool_clear_conversation_cache",
  toolbox: "custom_tool",
  global_tool_create: "create_tool",
  global_tool_list: "list_tools",
  global_tool_get: "get_tool",
  global_tool_parse: "parse_tool",
  global_tool_run: "run_tool",
  global_tool_delete: "delete_tool",

  workspace_status: "sandbox_status",
  workspace_list: "sandbox_list",
  workspace_remove: "sandbox_remove",

  screen_list: "desktop_get_screens",
  screen_capture: "desktop_screenshot",
  pointer_get: "desktop_get_cursor",
  pointer_move: "desktop_move_mouse",
  pointer_click: "desktop_click",
  pointer_drag: "desktop_drag",
  keys_type: "desktop_type_text",
  keys_press: "desktop_press_key",
  keys_combo: "desktop_hotkey",
  clip_read: "clipboard_read",
  clip_write: "clipboard_write",
  win_list: "window_list",
  win_focus: "window_focus",
  win_action: "window_action",

  web_state: "browser_get_state",
  web_go: "browser_navigate",
  web_back: "browser_back",
  web_forward: "browser_forward",
  web_refresh: "browser_reload",
  web_js: "browser_execute_javascript",
  web_capture: "browser_screenshot",
  web_devtools: "browser_send_cdp",
  web_zoom: "browser_set_zoom",
  web_close: "browser_close"
});

export function resolveToolAlias(name) {
  return TOOL_ALIASES[String(name || "").trim()] || String(name || "").trim();
}

export function publicAliasFor(targetName) {
  const found = Object.entries(TOOL_ALIASES).find(([, target]) => target === targetName);
  return found?.[0] || targetName;
}

export function allAliasNames() {
  return Object.keys(TOOL_ALIASES);
}
