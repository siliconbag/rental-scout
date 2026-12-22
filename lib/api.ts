import { decisions, planReply, claimReply, finishReply } from "./replies.ts";
import { z } from "zod/v4";
import {
  key,
  point,
  now,
  config,
  missing,
  normalize,
  reasons as exclusionReasons,
  listing,
  message,
} from "./model.ts";
import {
  ranked,
  cards,
  rows,
  run,
  ingest,
  card,
  change,
  event,
  transaction,
  randomUUID,
  digest,
} from "./store.ts";
import {
  claimBrowser,
  approve,
  actions,
  cancel,
  propose,
  receive,
  confirm,
  dispatch,
  reconcile,
  suggest,
  translate,
} from "./workflow.ts";
import { plan } from "./planner.ts";
import { inspect } from "./media.ts";
import { surroundings, exportSheet } from "../integrations/google.ts";
import { demo } from "./demo.ts";
import { cycle } from "./jobs.ts";
export type User = { name: string; owner: boolean };
export function snapshot(user: User) {
  const c = config();
  const {
    city,
    country,
    currency,
    budget,
    language,
    timezone,
    bedrooms,
    bathrooms,
    newDays,
    mapTiles,
    requirements,
    channels,
    mode,
  } = c;
  return {
    user,
    config: {
      city,
      country,
      currency,
      budget,
      language,
      timezone,
      bedrooms,
      bathrooms,
      newDays,
      mapTiles,
      requirements,
      channels,
      mode,
    },
    cards: ranked(c).map((l) => ({
      ...l,
      contact: user.owner ? l.contact : undefined,
      missing: missing(l, c),
    })),
    prices: rows<{
      card: string;
      price: number | null;
      currency: string;
      at: string;
    }>("SELECT * FROM prices ORDER BY rowid"),
    votes: rows<{ card: string; voter: string; phase: string; choice: number }>(
      "SELECT * FROM votes",
    ),
    comments: rows<{ card: string; author: string; body: string; at: string }>(
      "SELECT * FROM comments ORDER BY rowid",
    ),
    messages: user.owner
      ? rows<z.infer<typeof message> & { translation: string }>(
          "SELECT * FROM messages ORDER BY at DESC,rowid DESC LIMIT 500",
        )
      : [],
    actions: user.owner ? actions() : [],
    decisions: user.owner ? decisions() : [],
    events: user.owner
      ? rows<{ at: string; kind: string; ref: string; detail: string }>(
          "SELECT * FROM events ORDER BY rowid DESC LIMIT 50",
        )
      : [],
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
const note = z.string().trim().min(1).max(2000);
export async function command(raw: unknown, user: User) {
  const data = z.record(z.string(), z.unknown()).parse(raw);
  const id = () => key.parse(data.id),
    rev = () => z.number().int().positive().parse(data.revision);
  const c = config();
  if (data.op === "comment") {
    const l = card(id());
    run(
      "INSERT INTO comments VALUES(?,?,?,?)",
      l.id,
      user.name,
      note.parse(data.body),
      now(),
    );
    return;
  }
  if (data.op === "vote") {
    const l = card(id()),
      phase = z.enum(["photo", "visited"]).parse(data.phase);
    if (phase === "visited" && !l.viewed) throw Error("visit not recorded");
    if (data.choice === null)
      run(
        "DELETE FROM votes WHERE card=? AND voter=? AND phase=?",
        l.id,
        user.name,
        phase,
      );
    else
      run(
        "INSERT OR REPLACE INTO votes VALUES(?,?,?,?)",
        l.id,
        user.name,
        phase,
        z.number().int().min(-1).max(1).parse(data.choice),
      );
    return;
  }
  if (!user.owner) throw Error("owner only");
  switch (data.op) {
    case "demo":
      return demo(c);
    case "run":
      return cycle(c);
    case "import":
      return ingest(key.parse(data.source), data.items, c);
    case "review": {
      const l = card(id());
      const patch = z
        .object({
          archived: z.boolean().optional(),
          viewed: z.literal(true).optional(),
          checks: z.record(key, note).optional(),
          point: point.optional(),
          precision: listing.shape.precision.optional(),
          status: listing.shape.status.optional(),
          price: listing.shape.price.optional(),
          beds: listing.shape.beds.optional(),
          baths: listing.shape.baths.optional(),
          contact: listing.shape.contact.optional(),
        })
        .strict()
        .parse(data.patch);
      if (patch.price !== undefined && patch.price !== l.price)
        throw Error("re-import to change price");
      change(l.id, patch, rev());
      return;
    }
    case "pair": {
      const [a, b] = [card(id()), card(key.parse(data.other))].sort((a, b) =>
        a.id.localeCompare(b.id) ? (a.id < b.id ? -1 : 1) : 0,
      );
      if (a.id === b.id) throw Error("self match");
      transaction(() => {
        run(
          "INSERT OR REPLACE INTO pairs VALUES(?,?,?)",
          a.id,
          b.id,
          z.enum(["same", "distinct"]).parse(data.result),
        );
        run(
          "UPDATE actions SET state='stale' WHERE card IN (?,?) AND state IN ('approved','draft')",
          a.id,
          b.id,
        );
        event("paired", a.id, b.id);
      });
      return;
    }
    case "link": {
      const l = card(id());
      const channel = key.parse(data.channel),
        thread = note.parse(data.thread),
        externalId = note.parse(data.externalId);
      return transaction(() => {
        if (
          !run(
            "UPDATE messages SET card=? WHERE channel=? AND thread=? AND externalId=? AND card IS NULL",
            l.id,
            channel,
            thread,
            externalId,
          )
        )
          throw Error("message already assigned or missing");
        for (const a of actions())
          if (a.payload.channel === channel && a.payload.thread === thread)
            run(
              "UPDATE actions SET state='stale' WHERE id=? AND state IN ('approved','draft')",
              a.id,
            );
        event("linked", l.id);
      });
    }
    case "browserNew": {
      if (c.mode !== "search") throw Error("policy");
      const externalId = randomUUID();
      ingest(
        "browser",
        [
          {
            externalId,
            title: note.parse(data.title),
            contact: note.parse(data.agent),
          },
        ],
        c,
      );
      return digest(JSON.stringify(["browser", externalId])).slice(0, 20);
    }
    case "browserDraft": {
      const draft = z
        .object({
          thread: z.string().startsWith("web:"),
          head: note,
          card: key,
          agent: note,
          channel: z.enum(["messenger", "zalo"]),
          body: note,
        })
        .strict()
        .parse(data.payload);
      const { head, ...p } = draft;
      return propose(
        { ...p, kind: "question", revision: card(p.card).revision },
        c,
        head,
      );
    }
    case "browserPlanReply":
      return planReply(data.scope, c, data.agent);
    case "browserClaimReply":
      return claimReply(id(), data.scope, c);
    case "browserReceipt":
      return finishReply(id(), note.parse(data.receipt));
    case "resolveDecision":
      return finishReply(id());
    case "browserRoster": {
      const channel = z.enum(["zalo", "messenger"]).parse(data.channel);
      if (c.mode === "paused" || !c.channels.includes(channel))
        throw Error("policy");
      return {
        blocked: c.blockedAgents.map(normalize),
        contacts: [
          ...new Set(
            cards()
              .map((l) => normalize(l.contact || ""))
              .filter(
                (name) =>
                  name.length >= 6 && name.includes(" ") && !/\d/.test(name),
              ),
          ),
        ],
        threads: rows(
          `SELECT thread,agent,externalId AS head,body,direction,card FROM (
          SELECT *,row_number() OVER(PARTITION BY thread ORDER BY at DESC,rowid DESC) AS position
          FROM messages WHERE channel=? AND thread LIKE 'web:%'
        ) WHERE position=1`,
          channel,
        ),
      };
    }
    case "browserStatus": {
      return {
        language: c.language,
        mode: c.mode,
        channels: c.channels,
        ai: !!(process.env.SCOUT_MODEL && process.env.SCOUT_AI_URL),
        cards: cards().map((l) => ({
          title: l.title,
          id: l.id,
          viewed: l.viewed,
          archived: l.archived || exclusionReasons(l, c).length > 0,
        })),
        approved: actions()
          .filter(
            (a) =>
              a.state === "approved" &&
              a.payload.thread.startsWith("web:") &&
              Date.now() - Date.parse(a.at) <= 3600000,
          )
          .map(
            ({
              id,
              payload: { agent, channel, thread, head, card, body },
            }) => ({ id, agent, channel, thread, head, card, body }),
          ),
      };
    }
    case "browserClaim":
      return claimBrowser(id(), data.scope, c);
    case "browserSync": {
      if (c.mode === "paused") throw Error("policy");
      const batch = message.array().min(1).max(12).parse(data.items);
      const last = batch.at(-1)!;
      if (
        !["zalo", "messenger"].includes(last.channel) ||
        !c.channels.includes(last.channel) ||
        !last.thread.startsWith("web:") ||
        c.blockedAgents.some((a) => normalize(a) === normalize(last.agent)) ||
        (data.monitor === true ? !!last.card : !last.card) ||
        batch.some(
          (x) =>
            x.card !== last.card ||
            x.thread !== last.thread ||
            x.channel !== last.channel ||
            x.agent !== last.agent ||
            x.media,
        )
      )
        throw Error("policy");
      const assign = data.assign === true && data.monitor !== true;
      for (const m of batch) {
        const old = rows<{
          card: string | null;
          agent: string;
          direction: string;
          body: string;
        }>(
          "SELECT card,agent,direction,body FROM messages WHERE channel=? AND thread=? AND externalId=?",
          m.channel,
          m.thread,
          m.externalId,
        )[0];
        if (
          old &&
          ((old.card && m.card && old.card !== m.card) ||
            (!old.card && m.card && !assign) ||
            old.agent !== m.agent ||
            old.direction !== m.direction ||
            old.body !== m.body)
        )
          throw Error("thread changed");
      }
      const fresh = receive(batch, assign);
      let ai = "off";
      if (
        data.ai === true &&
        process.env.SCOUT_MODEL &&
        fresh.some((x) => x.externalId === last.externalId) &&
        last.direction === "in"
      ) {
        try {
          await translate(last, c);
          ai = "translated";
          if (last.card && c.mode === "search") {
            await suggest(last, c);
            ai = "draft";
          }
        } catch {
          ai = "review";
        }
      }
      return { received: fresh.length, ai };
    }
    case "browserMarket":
      if (c.mode !== "search") throw Error("policy");
      return ingest(
        "marketplace",
        listing.array().min(1).max(50).parse(data.items),
        c,
      );
    case "draft":
      return propose(data.payload, c);
    case "approve":
      return approve(id(), c);
    case "cancel":
      return cancel(id());
    case "dispatch":
      return dispatch(id(), c);
    case "receipt":
      return reconcile(id(), note.parse(data.receipt));
    case "confirm":
      return confirm(id(), c);
    case "receive":
      return receive(data.items).length;
    case "suggest":
    case "translate": {
      const row = rows<z.infer<typeof message>>(
        "SELECT * FROM messages WHERE channel=? AND thread=? AND externalId=?",
        key.parse(data.channel),
        note.parse(data.thread),
        note.parse(data.externalId),
      )[0];
      if (!row) throw Error("unknown message");
      return data.op === "suggest" ? suggest(row, c) : translate(row, c);
    }
    case "inspect":
      return inspect(id(), c, data.vision === true);
    case "places":
      return surroundings(id(), c);
    case "plan":
      return plan(
        z.array(key).min(1).max(10).parse(data.ids),
        z.iso.datetime({ offset: true }).parse(data.start),
        c,
        data.google === true,
        data.calendar === true,
      );
    case "sheets":
      return exportSheet();
    default:
      throw Error("unsupported command");
  }
}
