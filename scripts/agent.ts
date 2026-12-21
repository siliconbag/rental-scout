// Line-oriented JSON for tool runtimes. No network, owner actions or external writes.
import { createInterface } from "node:readline";
import { z } from "zod/v4";
import { config, key, missing } from "../lib/model.ts";
import { ranked } from "../lib/store.ts";
import { history, propose } from "../lib/workflow.ts";
import { plan } from "../lib/planner.ts";
const q = z
  .object({
    op: z.enum(["shortlist", "thread", "draft", "route"]),
    id: key.optional(),
    payload: z.unknown().optional(),
    ids: z.array(key).min(1).max(10).optional(),
    start: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const req = q.parse(JSON.parse(line)),
      c = config();
    if (c.mode === "paused") throw Error();
    const items = ranked(c);
    let result: unknown;
    if (req.op === "shortlist")
      result = items
        .filter((l) => !l.viewed && !l.reasons.length && !l.archived)
        .slice(0, 30)
        .map((l) => ({
          id: l.id,
          title: l.title,
          revision: l.revision,
          price: l.residentPrice ?? l.price,
          currency: l.currency,
          score: l.score,
          missing: missing(l, c),
          matches: l.matches,
        }));
    if (req.op === "thread") {
      const { channel, thread } = z
        .object({ channel: key, thread: z.string().min(1) })
        .parse(req.payload);
      if (!c.channels.includes(channel)) throw Error();
      result = history(channel, thread)
        .filter((m) => m.card === req.id && !!req.id)
        .map((m) => ({ body: m.body, direction: m.direction, at: m.at }));
    }
    if (req.op === "route" && req.ids && req.start)
      result = await plan(req.ids, req.start, c, false, false);
    if (req.op === "draft") result = propose(req.payload, c);
    if (result === undefined) throw Error();
    console.log(JSON.stringify({ ok: true, result }));
  } catch {
    console.log(JSON.stringify({ ok: false, error: "review required" }));
  }
}
