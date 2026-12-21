// Resolve the project first, even when the MCP host starts us elsewhere.
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
await import("./browser/start.ts");
