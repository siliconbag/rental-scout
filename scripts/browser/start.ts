import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { Controller, type Post } from "./controller.ts";
import { panel } from "./panel.ts";

if (existsSync(".env")) loadEnvFile(".env");
const port = Number(process.env.SCOUT_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Invalid SCOUT_PORT");
const url = "http://127.0.0.1:" + port;
const post: Post = async (op, data = {}) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Scout": "1",
  };
  if (process.env.SCOUT_PASSWORD)
    headers.Authorization =
      "Basic " +
      Buffer.from("owner:" + process.env.SCOUT_PASSWORD).toString("base64");
  const res = await fetch(url + "/api/scout", {
    headers,
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(140000),
    body: JSON.stringify({ op, ...data }),
  });
  if (!res.ok) throw Error("Catalog refused command");
  return (await res.json()).result;
};
try {
  const status = (await post("browserStatus")) as { language: string };
  const folder = resolve(".local/private-browser");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(folder, {
    headless: false,
    viewport: null,
    acceptDownloads: false,
    env: Object.fromEntries(
      Object.entries(process.env).filter(
        ([k, v]) => v !== undefined && !/^(?:SCOUT|GOOGLE)_/.test(k),
      ),
    ) as Record<string, string>,
  });
  const controller = new Controller(context, post);
  controller.mcpEnabled = process.argv.includes("--mcp");
  const tab = context.pages()[0] || (await context.newPage());
  await panel(tab, controller, url, status.language);
  const timer = setInterval(() => {
    void controller.tick("zalo");
    void controller.tick("messenger");
  }, 30000);
  const exit = () => {
    controller.stopAll();
    clearInterval(timer);
    void context.close().catch(() => {});
  };
  tab.on("close", exit);
  context.on("close", () => {
    controller.stopAll();
    clearInterval(timer);
  });
  process.once("SIGINT", exit);
  process.once("SIGTERM", exit);
  if (controller.mcpEnabled) {
    const { browserAgent } = await import("./tools.ts");
    const { StdioServerTransport } =
      await import("@modelcontextprotocol/sdk/server/stdio.js");
    const server = browserAgent(controller);
    process.stdin.once("end", exit);
    context.on("close", () => {
      void server.close();
      process.stdin.pause();
    });
    await server.connect(new StdioServerTransport());
  }
  console.error(
    "Rental Scout · " + url + " · Close the control tab to end the session.",
  );
} catch {
  console.error(
    "Check the running catalog, SCOUT_PORT and owner password. Run npm run browser:install and close any other Rental Scout browser.",
  );
  process.exit(1);
}
