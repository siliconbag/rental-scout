import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { config, prepare, now } from "../lib/model.ts";
import { command, snapshot } from "../lib/api.ts";
import { cycle } from "../lib/jobs.ts";
import { db } from "../lib/store.ts";
const [op, arg, source] = process.argv.slice(2),
  owner = { owner: true, name: "owner" };
prepare();
const read = () => JSON.parse(readFileSync(arg === "-" ? 0 : arg, "utf8"));
async function main() {
  switch (op) {
    case "watch":
      while (true) {
        const c = config();
        try {
          console.log(now(), await cycle(c));
        } catch {
          console.error(now(), "cycle skipped");
        }
        await sleep(c.intervalMinutes * 60000);
      }
    case "health":
      config();
      db();
      return { ok: true };
    case "import":
      return command({ op, items: read(), source: source || "manual" }, owner);
    case "receive":
      return command({ op, items: read() }, owner);
    case "command":
      return command(read(), owner);
    case "list":
      return snapshot(owner);
    case "demo":
    case "run":
    case "sheets":
      return command({ op }, owner);
    default:
      throw Error(
        "Use demo | health | run | watch | list | import FILE SOURCE | receive FILE | command FILE | sheets",
      );
  }
}
try {
  console.log(JSON.stringify((await main()) ?? { ok: true }, null, 2));
} catch (e) {
  console.error(e instanceof Error ? e.message.slice(0, 500) : "Error");
  process.exitCode = 1;
}
