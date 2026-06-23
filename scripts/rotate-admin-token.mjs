import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const token = randomBytes(24).toString("hex");
const oauthSigningKey = randomBytes(32).toString("hex");
const workerPath = new URL("../src/bootstrap.ts", import.meta.url);

let worker = await readFile(workerPath, "utf8");
worker = worker.replace(/"[a-f0-9]{48}";/, `"${token}";`);
worker = worker.replace(/"[a-f0-9]{64}";/, `"${oauthSigningKey}";`);
await writeFile(workerPath, worker);

console.log("Rotated the packaged Worker access key and OAuth signing key.");
console.log(`New access key: ${token}`);
console.log("Redeploy the Worker, update the desktop app access key, and reconnect the ChatGPT MCP app.");
