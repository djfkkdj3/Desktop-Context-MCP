import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import test from "node:test";

test("Windows package has one one-click launcher and no build scripts", async () => {
  const entries = await readdir(".");
  const launchers = entries.filter((name) => name.toLowerCase().endsWith(".cmd")).sort();
  assert.deepEqual(launchers, ["RUN.cmd"]);

  const source = await readFile("RUN.cmd", "utf8");
  assert.match(source, /One Click Run/i);
  assert.match(source, /logs\\RUN\.log/i);
  assert.match(source, /pause/i, "RUN.cmd must keep failures visible");
  assert.match(source, /node\.exe" desktop\\main\.mjs/i);
  assert.match(source, /No Docker\. No Podman\. No Electron\. No WebView2 build/i);
  assert.match(source, /clean Edge app window/i);
  assert.doesNotMatch(source, /npm\.cmd install|dotnet\.exe|electron-builder|docker\.exe|podman\.exe/i);

  await assert.rejects(() => stat("desktop/webview2-host"));
});

test("RUN.cmd supports documented one-file commands", async () => {
  const source = await readFile("RUN.cmd", "utf8");
  for (const command of ["run", "diagnose", "deploy", "token", "test", "help"]) {
    assert.match(source, new RegExp(`if /I "%COMMAND%"=="${command}"`, "i"));
  }
  assert.match(source, /npm\.cmd" exec --package wrangler@4\.98\.0 -- wrangler deploy/i);
  assert.match(source, /node\.exe" scripts\\rotate-admin-token\.mjs/i);
  assert.match(source, /npm\.cmd" test/i);
});

test("GitHub repository metadata is included", async () => {
  const workflow = await readFile(".github/workflows/ci.yml", "utf8");
  assert.match(workflow, /runs-on: windows-latest/i);
  assert.match(workflow, /node-version: 22/i);
  assert.match(workflow, /npm ci/i);
  assert.match(workflow, /npm test/i);

  const attrs = await readFile(".gitattributes", "utf8");
  assert.match(attrs, /\*\.cmd text eol=crlf/i);
  assert.match(attrs, /\*\.mjs text eol=lf/i);

  const upload = await readFile("GITHUB_UPLOAD.md", "utf8");
  assert.match(upload, /git init -b main/i);
  assert.match(upload, /git push -u origin main/i);
});

test("the npm lockfile is portable and has no Electron or WebView build dependency", async () => {
  const lock = await readFile("package-lock.json", "utf8");
  assert.doesNotMatch(lock, /applied-caas|internal\.api\.openai/i);
  assert.match(lock, /https:\/\/registry\.npmjs\.org\//i);
  assert.doesNotMatch(lock, /node_modules\/electron|electron-builder/i);
  assert.doesNotMatch(lock, /node_modules\/.*WebView2/i);
});
