import { collect } from "../integrations/sources.ts";
import { inbox } from "../integrations/channels.ts";
import {
  state,
  remember,
  ingest,
  event,
  cards,
  transaction,
  run,
} from "./store.ts";
import { inspect } from "./media.ts";
import { actions, receive, suggest, translate, dispatch } from "./workflow.ts";
import { now, type Config } from "./model.ts";

export async function cycle(c: Config) {
  if (c.mode === "paused") return [];
  const key = "cycle-lock",
    lease = String(Date.now() + 1800000);
  transaction(() => {
    if (Number(state(key)) > Date.now()) throw Error("running");
    remember(key, lease);
  });
  const report: string[] = [];
  async function job(id: string, fn: () => Promise<unknown>) {
    try {
      const detail = JSON.stringify(await fn());
      report.push(id + " " + detail);
      event("ok", id, detail);
    } catch {
      report.push(id + " failed");
      event("error", id);
    }
  }
  try {
    if (c.mode === "search") {
      for (const s of c.sources.filter((x) => x.enabled))
        await job(s.id, async () => {
          const { valid, invalid } = await collect(s, c);
          return { ...ingest(s.id, valid, c), invalid: invalid.length };
        });
      for (const l of cards()
        .filter(
          (x) =>
            !x.archived &&
            !x.viewed &&
            !x.hashes.length &&
            (x.photos.length || x.videos.length) &&
            !state("tried:" + x.id + ":" + x.revision),
        )
        .slice(0, 10)) {
        remember("tried:" + l.id + ":" + l.revision, now());
        await job("inspect-" + l.id, async () =>
          inspect(l.id, c, c.autoVision),
        );
      }
    }
    for (const channel of c.channels)
      await job(channel, async () => {
        const key =
          "cursor:" + (process.env.SCOUT_BRIDGE_URL || "files") + ":" + channel;
        const page = await inbox(channel, state(key), c);
        if (!page) return { received: 0 };
        const fresh = storePage(page.messages, key, page.cursor);
        for (const m of fresh.filter((x) => x.direction === "in")) {
          if (process.env.SCOUT_MODEL)
            await job("translate", async () => {
              await translate(m, c);
              return "translated";
            });
          if (c.autoDraft && c.mode === "search" && m.card)
            await job("draft", async () => suggest(m, c));
        }
        return { received: fresh.length };
      });
    if (process.env.SCOUT_SEND === "true")
      for (const a of actions().filter(
        (a) => a.state === "approved" && !a.payload.thread.startsWith("web:"),
      ))
        await job("send-" + a.id, async () => {
          await dispatch(a.id, c);
          return "sent";
        });
    return report;
  } finally {
    run("DELETE FROM state WHERE name=? AND value=?", key, lease);
  }
}
function storePage(messages: unknown[], key: string, cursor: string) {
  const fresh = receive(messages);
  remember(key, cursor);
  return fresh;
}
