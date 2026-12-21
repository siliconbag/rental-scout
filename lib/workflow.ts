import { z } from "zod/v4";
import {
  card,
  addMedia,
  rows,
  run,
  event,
  transaction,
  randomUUID,
  ranked,
  digest,
} from "./store.ts";
import {
  now,
  key,
  message,
  missing,
  normalize,
  type Config,
  type Message,
} from "./model.ts";
import { bridge } from "../integrations/http.ts";
import { ask } from "../integrations/ai.ts";
import { busy, schedule } from "../integrations/google.ts";
import { localBusy, overlaps, windowFor } from "./planner.ts";
export const instant = z.iso.datetime({ offset: true });
export const draft = z
  .object({
    kind: z.enum(["question", "terms", "visit", "thanks"]),
    card: key,
    revision: z.number().int(),
    body: z.string().trim().min(1).max(3000),
    channel: key,
    thread: z.string().min(1).max(200),
    agent: z.string().min(1).max(200),
    start: instant.optional(),
  })
  .strict();
type Draft = z.infer<typeof draft>;
type Payload = Draft & {
  head: string;
  scope: string;
  slot?: { start: string; end: string };
};
type Action = {
  id: string;
  kind: string;
  card: string;
  rev: number;
  payload: string;
  state: string;
  at: string;
  receipt: string | null;
};
export function actions() {
  return rows<Action>("SELECT * FROM actions ORDER BY at DESC").map((a) => ({
    ...a,
    payload: JSON.parse(a.payload) as Payload,
  }));
}
function action(id: string) {
  const a = actions().find((x) => x.id === id);
  if (!a) throw Error("unknown action");
  return a;
}
export function history(channel: string, thread: string) {
  return rows<Message & { translation?: string }>(
    "SELECT * FROM messages WHERE channel=? AND thread=? ORDER BY at DESC,rowid DESC LIMIT 30",
    channel,
    thread,
  ).reverse();
}
export function receive(raw: unknown, assignReviewed = false) {
  const msgs = message.array().max(500).parse(raw);
  return transaction(() => {
    const fresh: Message[] = [];
    for (const m of msgs) {
      if (m.card) card(m.card);
      if (m.media && (!m.card || m.direction !== "in"))
        throw Error("assign inbound property media first");
      const assigned =
        assignReviewed &&
        m.card &&
        run(
          "UPDATE messages SET card=? WHERE card IS NULL AND channel=? AND thread=? AND externalId=? AND agent=? AND direction=? AND body=?",
          m.card,
          m.channel,
          m.thread,
          m.externalId,
          m.agent,
          m.direction,
          m.body,
        );
      const inserted = run(
        "INSERT OR IGNORE INTO messages VALUES(?,?,?,?,?,?,?,?,NULL)",
        m.channel,
        m.thread,
        m.externalId,
        m.agent,
        new Date(m.at).toISOString(),
        m.direction,
        m.body,
        m.card || null,
      );
      if (assigned || inserted) {
        if (assigned) event("linked", m.card!);
        if (m.media && m.card) addMedia(card(m.card), m.media);
        if (inserted) fresh.push(m);
        for (const a of actions())
          if (
            ["approved", "draft"].includes(a.state) &&
            m.channel === a.payload.channel &&
            m.thread === a.payload.thread
          )
            run("UPDATE actions SET state='stale' WHERE id=?", a.id);
      }
    }
    return fresh;
  });
}
function blocked(c: Config, agent: string) {
  return c.blockedAgents.some((a) => normalize(a) === normalize(agent));
}
export async function translate(m: Message, c: Config) {
  const value = await ask("translator", { message: m.body }, c);
  run(
    "UPDATE messages SET translation=? WHERE channel=? AND thread=? AND externalId=?",
    value,
    m.channel,
    m.thread,
    m.externalId,
  );
  return value;
}
export async function suggest(m: Message, c: Config) {
  if (
    !m.card ||
    m.direction !== "in" ||
    blocked(c, m.agent) ||
    c.mode !== "search"
  )
    throw Error("manual review");
  const l = card(m.card),
    h = history(m.channel, m.thread);
  if (
    h.at(-1)?.externalId !== m.externalId ||
    l.viewed ||
    l.archived ||
    l.status === "rented"
  )
    throw Error("manual review");
  const body = await ask(
    "negotiator",
    {
      thread: h
        .filter((x) => x.card === m.card)
        .map(({ body, direction, card }) => ({ body, direction, card })),
      property: {
        id: l.id,
        title: l.title,
        price: l.price,
        beds: l.beds,
        baths: l.baths,
      },
      missing: missing(l, c),
      household: c.household,
    },
    c,
  );
  if (body === "REVIEW") throw Error("manual review");
  return propose(
    {
      channel: m.channel,
      thread: m.thread,
      agent: m.agent,
      body,
      kind: "question",
      card: l.id,
      revision: l.revision,
    },
    c,
    m.externalId,
  );
}
function validate(p: Payload, c: Config, id?: string) {
  const l = ranked(c).find((x) => x.id === p.card);
  if (!l || l.revision !== p.revision || p.scope !== digest(JSON.stringify(c)))
    throw Error("facts changed");
  if (
    c.mode === "paused" ||
    (c.mode === "closed") !== (p.kind === "thanks") ||
    blocked(c, p.agent) ||
    !c.channels.includes(p.channel)
  )
    throw Error("policy");
  const last = history(p.channel, p.thread).at(-1);
  if (
    (last?.externalId || "") !== p.head ||
    (last && (last.agent !== p.agent || last.card !== p.card))
  )
    throw Error("thread changed");
  if (p.kind === "thanks") {
    if (
      last?.direction !== "in" ||
      actions().some(
        (a) =>
          a.kind === "thanks" &&
          a.id !== id &&
          normalize(a.payload.agent) === normalize(p.agent) &&
          !["cancelled", "stale"].includes(a.state),
      )
    )
      throw Error("not a new question");
    return;
  }
  if (
    l.archived ||
    l.reasons.length ||
    l.matches.some((m) => m.match !== "same") ||
    l.matches.some((m) => m.viewed && p.kind !== "terms")
  )
    throw Error("review filters and duplicates");
  if (l.viewed && p.kind !== "terms") throw Error("already viewed");
  if (p.kind === "visit") {
    if (
      missing(l, c).length ||
      !p.slot ||
      Date.parse(p.slot.start) <= Date.now()
    )
      throw Error("verify before viewing");
    const w = windowFor(p.slot, c),
      existing = localBusy().filter((x) => x.id !== id);
    if (
      overlaps(Date.parse(w.start), Date.parse(w.end), existing) ||
      actions().some(
        (a) =>
          a.id !== id &&
          (a.card === p.card ||
            l.matches.some((m) => m.match === "same" && m.id === a.card)) &&
          a.kind === "visit" &&
          [
            "sending",
            "uncertain",
            "approved",
            "sent",
            "booking",
            "booked",
          ].includes(a.state) &&
          Date.parse(a.payload.slot!.end) > Date.now(),
      )
    )
      throw Error("viewing conflict");
  }
}
export function propose(raw: unknown, c: Config, expectedHead?: string) {
  const p = draft.parse(raw);
  return transaction(() => {
    const head = history(p.channel, p.thread).at(-1)?.externalId || "";
    if (expectedHead !== undefined && head !== expectedHead)
      throw Error("thread changed");
    const payload: Payload = { ...p, head, scope: digest(JSON.stringify(c)) };
    if (p.kind === "visit") {
      if (!p.start) throw Error("missing slot");
      payload.slot = {
        start: p.start,
        end: new Date(
          Date.parse(p.start) + c.visitMinutes * 60000,
        ).toISOString(),
      };
    }
    validate(payload, c);
    if (
      actions().some(
        (a) =>
          a.payload.thread === p.thread &&
          a.payload.channel === p.channel &&
          ["approved", "draft", "sending", "uncertain"].includes(a.state),
      )
    )
      throw Error("pending action");
    const id = randomUUID();
    run(
      "INSERT INTO actions VALUES(?,?,?,?,?,'draft',?,NULL)",
      id,
      p.kind,
      p.card,
      p.revision,
      JSON.stringify(payload),
      now(),
    );
    event("draft", id);
    return id;
  });
}
export function approve(id: string, c: Config) {
  transaction(() => {
    const a = action(id);
    validate(a.payload, c, id);
    if (
      !run(
        "UPDATE actions SET state='approved',at=? WHERE id=? AND state='draft'",
        now(),
        id,
      )
    )
      throw Error("not pending");
    event("approved", id);
  });
}
export function cancel(id: string) {
  if (
    !run(
      "UPDATE actions SET state='cancelled' WHERE id=? AND state IN ('draft','approved')",
      id,
    )
  )
    throw Error("not pending");
  event("cancelled", id);
}
async function free(p: Payload, c: Config) {
  if (!p.slot) return;
  const { start, end } = windowFor(p.slot, c);
  if ((await busy(start, end, c)).length) throw Error("calendar busy");
}
export async function dispatch(id: string, c: Config) {
  if (process.env.SCOUT_SEND !== "true") throw Error("sending disabled");
  const a = action(id),
    p = a.payload;
  if (a.state !== "approved" || Date.now() - Date.parse(a.at) > 3600000)
    throw Error("expired or unapproved");
  if (p.thread.startsWith("web:")) throw Error("browser only");
  validate(p, c, id);
  await free(p, c);
  const check = await bridge("preflight", {
    channel: p.channel,
    thread: p.thread,
    agent: p.agent,
  });
  if (
    check.head !== p.head ||
    check.agent !== p.agent ||
    check.draft !== false ||
    check.active !== false ||
    check.alreadyAnswered !== false
  )
    throw Error("unsafe thread");
  transaction(() => {
    validate(p, c, id);
    if (
      !run(
        "UPDATE actions SET state='sending' WHERE id=? AND state='approved'",
        id,
      )
    )
      throw Error("claimed");
  });
  try {
    const result = await bridge("send", {
      idempotencyKey: id,
      channel: p.channel,
      agent: p.agent,
      thread: p.thread,
      body: p.body,
      expectedHead: p.head,
    });
    const receipt = z.string().min(1).max(200).parse(result.receipt);
    transaction(() => {
      run("UPDATE actions SET state='sent',receipt=? WHERE id=?", receipt, id);
      run(
        "INSERT OR IGNORE INTO messages VALUES(?,?,?,?,?,?,?,?,NULL)",
        p.channel,
        p.thread,
        receipt,
        p.agent,
        now(),
        "out",
        p.body,
        p.card,
      );
      event("sent", id);
    });
    return receipt;
  } catch (err) {
    run("UPDATE actions SET state='uncertain' WHERE id=?", id);
    event("check-receipt", id);
    throw err;
  }
}
export function reconcile(id: string, receipt: string) {
  const a = action(id),
    p = a.payload;
  transaction(() => {
    if (
      !run(
        "UPDATE actions SET state='sent',receipt=? WHERE id=? AND state IN ('sending','uncertain','approved')",
        z.string().trim().min(1).max(200).parse(receipt),
        id,
      )
    )
      throw Error("not reconcilable");
    run(
      "INSERT OR IGNORE INTO messages VALUES(?,?,?,?,?,?,?,?,NULL)",
      p.channel,
      p.thread,
      receipt,
      p.agent,
      now(),
      "out",
      p.body,
      p.card,
    );
    event("manual-receipt", id);
  });
}
export async function confirm(id: string, c: Config) {
  const a = action(id),
    p = a.payload;
  if (
    !p.slot ||
    a.state !== "sent" ||
    !a.receipt ||
    process.env.SCOUT_CALENDAR_WRITE !== "true"
  )
    throw Error("missing confirmation or permission");
  // Require evidence of a reply plus the owner's explicit confirmation.
  if (history(p.channel, p.thread).at(-1)?.direction !== "in")
    throw Error("missing reply");
  const current = {
    ...p,
    head: history(p.channel, p.thread).at(-1)?.externalId || "",
  };
  validate(current, c, id);
  await free(p, c);
  transaction(() => {
    validate(current, c, id);
    if (
      !run("UPDATE actions SET state='booking' WHERE id=? AND state='sent'", id)
    )
      throw Error("claimed");
  });
  try {
    const eventId = await schedule(p.card, id, p.slot.start, p.slot.end, c);
    run("UPDATE actions SET state='booked' WHERE id=?", id);
    event("booked", id, eventId);
  } catch (err) {
    event("check-calendar", id);
    throw err;
  }
}

// A browser delivery is claimed once, after a second explicit confirmation
// in the local panel. A crash leaves it in "sending" for manual reconciliation.
export async function claimBrowser(id: string, raw: unknown, c: Config) {
  const scope = z
    .object({
      channel: z.enum(["zalo", "messenger"]),
      thread: z.string().startsWith("web:"),
      agent: z.string(),
      card: key,
      head: z.string().min(1),
      body: z.string(),
    })
    .strict()
    .parse(raw);
  const a = action(id),
    p = a.payload;
  function check() {
    if (
      a.state !== "approved" ||
      Date.now() - Date.parse(a.at) > 3600000 ||
      Object.entries(scope).some(([k, v]) => p[k as keyof typeof scope] !== v)
    )
      throw Error("expired or unapproved");
    validate(p, c, id);
  }
  check();
  await free(p, c);
  transaction(() => {
    check();
    if (
      !run(
        "UPDATE actions SET state='sending' WHERE id=? AND state='approved'",
        id,
      )
    )
      throw Error("claimed");
    event("browser-claim", id);
  });
  return { body: p.body };
}
