# Desktop Context MCP

Desktop Context MCP is a Windows desktop bridge that lets an MCP-compatible model work inside local, background workspaces. It can run Python, use a hidden browser, read and write workspace files, run Windows commands, create reusable tools, and show all activity in a local control panel.

It is designed to be simple to start: extract the folder and double-click `RUN.cmd`.

## What it does

- Opens a local control panel in a clean Microsoft Edge app profile.
- Connects your Windows desktop host to a Cloudflare Worker MCP endpoint.
- Gives each model instance its own workspace, browser profile, Python sessions, process handles, and generated-tool state.
- Runs long tasks asynchronously so the model can check progress later instead of waiting on every call.
- Lets models create Python-backed tools that can be reused later.
- Uses short, predictable tool aliases such as `py_run`, `web_go`, `cmd_run`, and `global_tool_run`.
- Keeps browser automation in background profiles instead of your normal Edge profile.

No Docker, Podman, Electron, WebView2 build step, or separate installer build is required.

## Requirements

- Windows 10 or Windows 11.
- Node.js 22 or newer.
- Microsoft Edge or Chrome.
- Python on `PATH` for Python execution and Python-backed generated tools.
- A Cloudflare account if you want a remote MCP endpoint.

## Quick start

1. Extract the ZIP to a normal folder.
2. Double-click `RUN.cmd`.
3. Wait for the control panel to open.
4. Enter your Worker URL and access key if prompted.
5. Deploy the Worker from the same folder:

```bat
RUN.cmd deploy
```

6. Connect your MCP client to:

```text
https://YOUR-WORKER.workers.dev/mcp
```

7. Reconnect or rescan tools in the MCP client after deployment.

## The control panel

The control panel shows what the connected models are doing.

You can use it to view:

- connection status
- current and previous tool calls
- background task status
- streamed task output
- generated tools
- model workspaces
- local activity logs
- saved settings

The control panel uses a temporary Edge profile created for this app. It does not use your normal Edge profile, cookies, extensions, browsing history, or signed-in browser state.

## Tool aliases

The MCP surface uses short aliases so models do not have to guess internal function names.

| Alias | What it does |
| --- | --- |
| `connection_status` | Check whether the desktop host is connected. |
| `py_run` | Run Python code in the current model workspace. |
| `cmd_run` | Run a Windows command in the current model workspace. |
| `web_go` | Navigate the background browser. |
| `web_js` | Run JavaScript in the background browser. |
| `web_capture` | Capture the current browser page. |
| `web_state` | Read browser state such as URL and title. |
| `web_close` | Close the background browser and optionally clear its profile. |
| `file_list` | List files in a workspace. |
| `file_find` | Search for files in a workspace. |
| `text_read` | Read a text file. |
| `text_write` | Write a text file. |
| `workspace_list` | List model workspaces. |
| `workspace_remove` | Remove a workspace. |
| `async_list` | List background tasks. |
| `async_status` | Check one background task. |
| `async_read` | Read streamed task output. |
| `async_result` | Fetch the result of a completed task. |
| `async_cancel` | Cancel a background task. |
| `toolbox` | List, inspect, create, update, delete, or run available tools. |
| `global_tool_create` | Create a reusable global Python tool. |
| `global_tool_list` | List reusable global tools. |
| `global_tool_run` | Run an alias, built-in tool, or generated tool even if the visible tool list is stale. |
| `global_tool_delete` | Delete a reusable global tool. |

## Example model requests

Ask the model to check the connection:

```text
Check connection_status and tell me whether the desktop host is connected.
```

Ask it to run Python:

```text
Use py_run to print the Python version and list the current workspace.
```

Ask it to use the background browser:

```text
Use web_go to open https://example.com, then use web_state to read the page title.
```

Ask it to build in the workspace:

```text
Create a small Python project in the workspace, run its tests, and use async_result to report the final result.
```

Ask it to create a reusable tool:

```text
Create a global tool that summarizes a Python project directory, then run it on the current workspace.
```

## Background tasks

Most execution tools return a task ID quickly. The task keeps running in the background. The model can then use:

- `async_status` to check whether it is queued, running, completed, failed, or cancelled
- `async_read` to read streamed output
- `async_result` to get the final result
- `async_cancel` to stop it

This keeps longer actions from blocking the whole session.

## Workspaces

Each model instance gets an isolated workspace under your local app data folder. Workspace files, hidden browser profiles, generated-tool state, Python sessions, and background process handles are tracked per instance.

If an MCP client sends a stable instance ID, multiple models can work at the same time without sharing the same Python sessions, browser profile, process handles, or workspace state.

## Generated tools

Models can create Python tools for repeated work.

- Conversation tools are private to the current conversation.
- Global tools are reusable across conversations.
- Created tools are saved on disk and survive restarts.
- `global_tool_run` can run a new tool even if the MCP client has not refreshed its visible tool list yet.

A generated Python tool should define one of these entry points:

```python
def main(args):
    return {"ok": True}
```

or:

```python
def main(args, context):
    return {"workspace": context.get("workspace")}
```

## Launcher commands

`RUN.cmd` is the only launcher you need.

```bat
RUN.cmd              Start the desktop host and control panel
RUN.cmd run          Same as double-clicking RUN.cmd
RUN.cmd diagnose     Check Node, npm, Python, Edge/Chrome, DNS, and local paths
RUN.cmd token        Rotate the local access key
RUN.cmd deploy       Deploy the Cloudflare Worker
RUN.cmd test         Run verification checks
RUN.cmd help         Print launcher help
```

## Local data

Desktop Context MCP stores runtime data under your local app data folder, including:

- saved settings
- workspace files
- hidden browser profiles
- generated tools
- task history
- logs

The exact path is shown in the control panel and in diagnostic output.

## Troubleshooting

### `RUN.cmd` opens and closes quickly

Run it from a terminal so the message stays visible:

```bat
RUN.cmd diagnose
```

Then check the `logs` folder created next to the launcher.

### The MCP client still shows old tool names

Redeploy the Worker from this folder and reconnect or rescan the MCP app:

```bat
RUN.cmd deploy
```

### Python tools fail

Make sure Python is installed and available on `PATH`:

```bat
python --version
```

Then run:

```bat
RUN.cmd diagnose
```

### Browser tools open the wrong profile

The visible control panel uses its own clean Edge app profile. Model browser tools use separate hidden profiles per workspace. If you want to reset a model browser profile, use `web_close` with profile clearing or remove that workspace from the control panel.

### A workspace will not remove

Close any process that may still be using files in the workspace, then try `workspace_remove` again or use the control panel workspace removal action.

## Verify the install

Run:

```bat
RUN.cmd test
```

The verification checks the launcher, Worker build, tool routing, browser aliases, async task controls, generated tools, and workspace management.
