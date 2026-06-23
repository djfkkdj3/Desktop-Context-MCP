import { writeFile } from "node:fs/promises";
import { DESKTOP_TOOLS } from "../desktop/core/tool-definitions.mjs";

const tools = DESKTOP_TOOLS.map((entry) => ({
  name: entry.function.name,
  description: entry.function.description,
  inputSchema: entry.function.parameters
}));
const source = `// Generated from desktop/core/tool-definitions.mjs. Do not edit by hand.\nexport const DESKTOP_TOOL_DEFINITIONS = ${JSON.stringify(tools, null, 2)} as const;\n\nexport type DesktopToolName = typeof DESKTOP_TOOL_DEFINITIONS[number]["name"];\n`;
await writeFile(new URL("../src/desktop-tools.generated.ts", import.meta.url), source);
console.log(`Generated ${tools.length} MCP desktop tool definitions.`);
