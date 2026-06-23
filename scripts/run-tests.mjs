import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const desktopFiles = readdirSync("desktop/tests")
  .filter((name) => name.endsWith(".test.mjs"))
  .sort();

// Run the real Python manager tests before the dynamic-tool tests. Some CI
// sandboxes throttle process creation after many short Python validations,
// which can make later Python startup appear frozen even though the product
// code is healthy. Each file still runs in its own Node process.
desktopFiles.sort((a, b) => {
  if (a === "python-manager.test.mjs") return -1;
  if (b === "python-manager.test.mjs") return 1;
  return a.localeCompare(b);
});

const files = [
  ...desktopFiles.map((name) => join("desktop/tests", name)),
  ...readdirSync("tests")
    .filter((name) => name.endsWith(".test.mjs") || name.endsWith(".test.ts"))
    .sort()
    .map((name) => join("tests", name)),
];

if (files.length === 0) {
  console.error("No test files were found.");
  process.exit(1);
}

let totalPassedFiles = 0;
for (const file of files) {
  console.log(`\n=== Running ${file} ===`);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--test", "--test-concurrency=1", "--test-force-exit", file],
      { stdio: "inherit", env: process.env },
    );
    child.once("error", reject);
    child.once("exit", (exitCode, signal) => {
      if (signal) {
        console.error(`Test file ${file} exited from signal ${signal}`);
        resolve(1);
      } else {
        resolve(exitCode ?? 1);
      }
    });
  });
  if (code !== 0) {
    console.error(`Test file failed: ${file}`);
    process.exit(code);
  }
  totalPassedFiles += 1;
  await new Promise((resolve) => setTimeout(resolve, 750));
}

console.log(`\nAll ${totalPassedFiles} test files passed.`);
