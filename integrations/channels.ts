import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import { dir, key, message, type Config } from "../lib/model.ts";
import { digest } from "../lib/store.ts";
import { bridge } from "./http.ts";
const link = z.object({
  thread: z.string().min(1),
  agent: z.string().min(1),
  card: key.optional(),
});
// Each data drop is restricted to one rental thread. Never infer a sender from order.
export function parseExport(channel: string, data: unknown) {
  if (Array.isArray(data)) return message.array().parse(data);
  const batch = link.parse(data);
  if (channel === "messenger") {
    const m = link
      .extend({
        self: z.string().min(1),
        messages: z.array(
          z.object({
            sender_name: z.string(),
            timestamp_ms: z.number().int(),
            content: z.string().optional(),
            id: z.string().optional(),
            card: key.optional(),
          }),
        ),
      })
      .parse(data);
    return m.messages.map((x) => {
      if (
        (x.sender_name !== m.agent && x.sender_name !== m.self) ||
        m.agent === m.self
      )
        throw Error("not a known one-to-one thread");
      if (!x.content && !x.id) throw Error("unidentified attachment");
      return {
        ...batch,
        channel,
        card: x.card || batch.card,
        externalId:
          x.id ||
          digest(
            JSON.stringify([
              m.thread,
              x.sender_name,
              x.timestamp_ms,
              x.content,
            ]),
          ),
        at: new Date(x.timestamp_ms).toISOString(),
        body: x.content || "[attachment]",
        direction: x.sender_name === m.self ? "out" : "in",
      };
    });
  }
  if (channel === "zalo") {
    const m = link
      .extend({
        messages: z.array(
          z.object({
            id: z.string().min(1),
            sender: z.enum(["self", "agent"]),
            at: z.string(),
            text: z.string().min(1),
            card: key.optional(),
          }),
        ),
      })
      .parse(data);
    return m.messages.map((x) => ({
      ...batch,
      channel,
      card: x.card || batch.card,
      externalId: x.id,
      at: x.at,
      body: x.text,
      direction: x.sender === "self" ? "out" : "in",
    }));
  }
  throw Error("use a normalized array");
}
export async function inbox(
  channel: string,
  cursor: string | undefined,
  c: Config,
) {
  if (!c.channels.includes(channel)) throw Error("disabled channel");
  if (process.env.SCOUT_BRIDGE_URL) {
    const result = await bridge("inbox", { channel, cursor: cursor || null });
    return z
      .object({
        messages: z.array(
          z.object({ channel: z.literal(channel) }).passthrough(),
        ),
        cursor: z.string().min(1),
      })
      .parse(result);
  }
  const name = join(dir, "inbox", key.parse(channel) + ".json");
  let raw: string;
  try {
    raw = await readFile(name, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  if (digest(raw) === cursor) return null;
  const items = parseExport(channel, JSON.parse(raw));
  if (items.some((m) => m.channel !== channel)) throw Error("channel mismatch");
  return { cursor: digest(raw), messages: items };
}
