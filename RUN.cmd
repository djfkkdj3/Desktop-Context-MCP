@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Desktop Context MCP - One Click Run

if not exist "%~dp0logs" mkdir "%~dp0logs" >nul 2>nul
set "LOG_FILE=%~dp0logs\RUN.log"
>"%LOG_FILE%" echo ==== Desktop Context MCP RUN.cmd started %date% %time% ====

echo.
echo Desktop Context MCP v4.5.5 - One Click Run
echo Log: "%LOG_FILE%"
echo Runtime: Windows Node host + clean Microsoft Edge app-mode control panel.
echo No Docker. No Podman. No Electron. No WebView2 build. No npm install required to run the desktop app.
echo.

set "COMMAND=%~1"
if "%COMMAND%"=="" set "COMMAND=run"

if /I "%COMMAND%"=="run" goto main
if /I "%COMMAND%"=="start" goto main
if /I "%COMMAND%"=="desktop" goto main
if /I "%COMMAND%"=="diagnose" goto diagnose
if /I "%COMMAND%"=="deploy" goto deploy
if /I "%COMMAND%"=="token" goto token
if /I "%COMMAND%"=="rotate-token" goto token
if /I "%COMMAND%"=="test" goto test
if /I "%COMMAND%"=="help" goto help
if /I "%COMMAND%"=="/?" goto help

echo ERROR: Unknown command "%COMMAND%".
echo.
goto help

:finish
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" (
  echo ============================================================
  echo COMMAND FAILED with exit code %RESULT%.
  echo This window will remain open so the error can be read.
  echo Log: "%LOG_FILE%"
  echo ============================================================
  >>"%LOG_FILE%" echo ==== FAILED with exit code %RESULT% at %date% %time% ====
  echo.
  pause
  exit /b %RESULT%
)

echo Done.
>>"%LOG_FILE%" echo ==== Completed successfully at %date% %time% ====
echo.
pause
exit /b 0

:main
call :check_node
if errorlevel 1 goto finish
call :check_python
if errorlevel 1 goto finish
call :check_edge
if errorlevel 1 goto finish

echo Starting Desktop Context MCP...
echo A clean Edge app window will open for the control panel.
echo Hidden model browsers use separate per-instance profiles under the app data workspace.
echo Close this console or press Ctrl+C to stop the host.
echo.
>>"%LOG_FILE%" echo Starting node desktop\main.mjs
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-run-logged.ps1" -LogFile "%LOG_FILE%" -Executable "node.exe" desktop\main.mjs
goto finish

:deploy
call :check_node
if errorlevel 1 goto finish
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found in PATH.
  >>"%LOG_FILE%" echo ERROR: npm was not found in PATH.
  exit /b 20
)
echo Deploying Cloudflare Worker with wrangler 4.98.0...
echo This uses npm exec and does not require a global wrangler install.
>>"%LOG_FILE%" echo Deploying Worker with npm exec --package wrangler@4.98.0
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-run-logged.ps1" -LogFile "%LOG_FILE%" -Executable "npm.cmd" exec --package wrangler@4.98.0 -- wrangler deploy
goto finish

:token
call :check_node
if errorlevel 1 goto finish
echo Rotating admin/access token...
>>"%LOG_FILE%" echo Rotating admin token
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-run-logged.ps1" -LogFile "%LOG_FILE%" -Executable "node.exe" scripts\rotate-admin-token.mjs
goto finish

:test
call :check_node
if errorlevel 1 goto finish
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found in PATH.
  >>"%LOG_FILE%" echo ERROR: npm was not found in PATH.
  exit /b 20
)
if not exist "%~dp0node_modules" (
  echo Installing development dependencies with npm ci...
  >>"%LOG_FILE%" echo Running npm ci
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-run-logged.ps1" -LogFile "%LOG_FILE%" -Executable "npm.cmd" ci
  if errorlevel 1 goto finish
)
echo Running tests...
>>"%LOG_FILE%" echo Running npm test
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-run-logged.ps1" -LogFile "%LOG_FILE%" -Executable "npm.cmd" test
goto finish

:diagnose
call :check_node
set "NODE_RESULT=%ERRORLEVEL%"
call :check_python
set "PY_RESULT=%ERRORLEVEL%"
call :check_edge
set "EDGE_RESULT=%ERRORLEVEL%"
echo.
echo Diagnostics summary:
echo   Node.js required: 22 or newer. Result: %NODE_RESULT%
echo   Python required: Python 3 or py launcher. Result: %PY_RESULT%
echo   Edge required: Microsoft Edge app-mode UI. Result: %EDGE_RESULT%
echo.
echo Optional for deploy/test: npm, network access to registry.npmjs.org, and Cloudflare login.
where npm.cmd >nul 2>nul && echo npm: found || echo npm: missing
powershell.exe -NoLogo -NoProfile -Command "try { Resolve-DnsName registry.npmjs.org -ErrorAction Stop | Out-Null; 'DNS registry.npmjs.org: ok' } catch { 'DNS registry.npmjs.org: failed' }" 2>nul
powershell.exe -NoLogo -NoProfile -Command "try { Resolve-DnsName github.com -ErrorAction Stop | Out-Null; 'DNS github.com: ok' } catch { 'DNS github.com: failed' }" 2>nul
if not "%NODE_RESULT%%PY_RESULT%%EDGE_RESULT%"=="000" exit /b 1
exit /b 0

:help
echo Usage:
echo   RUN.cmd             Start the desktop host and control panel.
echo   RUN.cmd run         Same as double-click.
echo   RUN.cmd diagnose    Check Node, Python, Edge, npm, and DNS.
echo   RUN.cmd token       Rotate the local access key.
echo   RUN.cmd deploy      Deploy the Worker using npm exec wrangler.
echo   RUN.cmd test        Install dev dependencies if needed and run tests.
echo.
exit /b 0

:check_node
where node.exe >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js was not found in PATH.
  echo Install Node.js 22 or newer, close this window, and run RUN.cmd again.
  >>"%LOG_FILE%" echo ERROR: node.exe was not found in PATH.
  exit /b 10
)
for /f "delims=" %%V in ('node -p "process.versions.node" 2^>nul') do set "NODE_VERSION=%%V"
for /f "delims=" %%V in ('node -p "Number(process.versions.node.split('.')[0])" 2^>nul') do set "NODE_MAJOR=%%V"
echo Node.js: !NODE_VERSION!
>>"%LOG_FILE%" echo Node.js: !NODE_VERSION!
if not defined NODE_MAJOR exit /b 12
if !NODE_MAJOR! LSS 22 (
  echo ERROR: Node.js 22 or newer is required. Installed: !NODE_VERSION!
  >>"%LOG_FILE%" echo ERROR: Node.js 22 or newer is required.
  exit /b 13
)
exit /b 0

:check_python
where py.exe >nul 2>nul && (
  echo Python launcher: found
  >>"%LOG_FILE%" echo Python launcher: found
  exit /b 0
)
where python.exe >nul 2>nul && (
  echo Python: found
  >>"%LOG_FILE%" echo Python: found
  exit /b 0
)
echo ERROR: Python was not found in PATH.
echo Install Python 3 for Windows or set DESKTOP_MCP_PYTHON before running.
>>"%LOG_FILE%" echo ERROR: Python was not found in PATH.
exit /b 40

:check_edge
set "EDGE_FOUND="
where msedge.exe >nul 2>nul && set "EDGE_FOUND=msedge.exe"
if not defined EDGE_FOUND if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "EDGE_FOUND=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined EDGE_FOUND if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "EDGE_FOUND=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if defined EDGE_FOUND (
  echo Microsoft Edge: !EDGE_FOUND!
  >>"%LOG_FILE%" echo Microsoft Edge: !EDGE_FOUND!
  exit /b 0
)
echo ERROR: Microsoft Edge was not found.
echo Install Microsoft Edge or set DESKTOP_MCP_UI_BROWSER to msedge.exe.
>>"%LOG_FILE%" echo ERROR: Microsoft Edge was not found.
exit /b 41
