import { checkProposal, housingFacts } from "./composition.ts";
import { compose, outboundRisk, contextualBoundary } from "./composition.ts";
import { z } from "zod/v4";
import { ask } from "../integrations/ai.ts";
import { normalize, now, type Config } from "./model.ts";
import { actions, history } from "./workflow.ts";
import {
  digest,
  event,
  randomUUID,
  ranked,
  rows,
  run,
  transaction,
} from "./store.ts";
import { boundary, routineIntent, templates, unsafe } from "./routine.ts";

type Reply = {
  id: string;
  channel: string;
  thread: string;
  head: string;
  agent: string;
  kind: string;
  body: string;
  phase: string;
  scope: string;
  at: string;
};
const target = z.object({
  channel: z.enum(["zalo", "messenger"]),
  thread: z.string().regex(/^web:[a-f0-9]{32}$/),
  head: z.string().min(1),
  agent: z.string().min(1),
});
const request = target.extend({
  since: z.string().min(1),
  included: z.boolean(),
  model: z.union([z.literal(false), z.literal("compose"), z.literal("agent")]),
});
type Request = z.infer<typeof request>;

export function decisions() {
  return rows<
    Pick<
      Reply,
      "id" | "channel" | "thread" | "agent" | "kind" | "phase" | "body" | "at"
    > & { incoming: string; translation: string | null }
  >(`SELECT r.id,r.channel,r.thread,r.agent,r.kind,r.phase,r.body,r.at,r.incoming,CASE WHEN r.incoming=m.body THEN m.translation END AS translation
 FROM replies r JOIN messages m ON m.channel=r.channel AND m.thread=r.thread AND m.externalId=r.head
 WHERE r.phase IN ('review','sending') ORDER BY r.at DESC`);
}
function held(r: Request) {
  return (
    rows(
      "SELECT id FROM replies WHERE channel=? AND thread=? AND phase IN ('review','sending')",
      r.channel,
      r.thread,
    ).length > 0
  );
}
function context(r: Request, c: Config) {
  if (
    c.mode !== "search" ||
    !c.channels.includes(r.channel) ||
    c.blockedAgents.some((a) => normalize(a) === normalize(r.agent))
  )
    return;
  const h = history(r.channel, r.thread),
    i = h.findIndex((m) => m.externalId === r.since);
  if (
    i < 0 ||
    i === h.length - 1 ||
    h.at(-1)?.externalId !== r.head ||
    h.some((m) => m.agent !== r.agent)
  )
    return;
  const changes = h.slice(i + 1);
  const afterPhone = changes.findLastIndex((m) => m.direction === "out");
  const batch = changes.slice(afterPhone + 1);
  if (!batch.length) return;
  if (
    batch.some((m) => m.direction !== "in" || m.card) ||
    (r.model !== "agent" && Date.now() - Date.parse(batch.at(-1)!.at) > 120000)
  )
    return;
  const incoming = batch.map((m) => m.body).join("\n");
  const ids = rows<{ card: string }>(
    "SELECT DISTINCT card FROM messages WHERE channel=? AND thread=? AND card IS NOT NULL",
    r.channel,
    r.thread,
  );
  const homes = ranked(c).filter((l) => ids.some((t) => t.card === l.id));
  const active =
    (ids.length === 1 || (!ids.length && r.included)) &&
    homes.length === ids.length &&
    homes.every(
      (l) => !l.viewed && !l.archived && !l.reasons.length && !l.matches.length,
    );
  const pending = actions().some(
    (a) =>
      a.payload.channel === r.channel &&
      a.payload.thread === r.thread &&
      ["approved", "draft", "sending", "uncertain", "booking"].includes(
        a.state,
      ),
  );
  const scope = digest(
    JSON.stringify([
      c,
      homes.map((l) => [l.id, l.revision]),
      r,
      h.map((m) => [m.externalId, m.body, m.direction, m.card]),
    ]),
  );
  return {
    h,
    incoming,
    scope,
    exchange: { prior: h.slice(0, i + 1), fresh: batch, home: homes[0] },
    active: afterPhone < 0 && active && !pending,
  };
}
function bind(scope: string, kind: string, body: string) {
  return digest(JSON.stringify([scope, kind, body]));
}
function insert(
  r: Request,
  kind: string,
  body: string,
  scope: string,
  incoming: string,
) {
  const id = randomUUID(),
    phase = body ? "ready" : "review";
  if (
    !run(
      "INSERT OR IGNORE INTO replies VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)",
      id,
      r.channel,
      r.thread,
      r.head,
      r.agent,
      kind,
      body,
      phase,
      bind(scope, kind, body),
      now(),
      incoming,
    )
  )
    return;
  event("browser-" + phase, id, kind);
  return { id, phase, body };
}

// Only the server creates a delivery plan. Revalidate the exact reviewed text at claim time.
export async function planReply(raw: unknown, c: Config, agent?: unknown) {
  const r = request.parse(raw),
    ctx = context(r, c);
  if (!ctx) return;
  const { incoming, h, scope } = ctx;
  const rule = r.model ? contextualBoundary(incoming) : boundary(incoming);
  if (rule) return insert(r, rule, "", scope, incoming);
  if (!ctx.active || held(r) || unsafe(incoming)) return;
  if (r.model === "agent") {
    if (agent === undefined)
      return {
        phase: "delegate",
        binding: scope,
        facts: housingFacts(ctx.exchange, c),
        id: "",
        body: "",
      };
    const delegated = z
      .object({ binding: z.string(), proposal: z.unknown() })
      .strict()
      .parse(agent);
    if (delegated.binding !== scope) return;
    const choice = checkProposal(delegated.proposal, ctx.exchange);
    if (choice.action === "skip") return;
    if (choice.action !== "reply")
      return insert(r, choice.action, "", scope, incoming);
    return insert(r, "agent", choice.body, scope, incoming);
  }
  if (r.model === "compose") {
    let result: Awaited<ReturnType<typeof compose>>;
    try {
      result = await compose(ctx.exchange, c);
    } catch {
      // An invalid or missing review must never degrade into a template send.
      event("reply-unavailable", r.channel);
      return;
    }
    const current = context(r, c);
    if (!current?.active || current.scope !== scope || held(r)) return;
    if (result.action === "skip") return;
    if (result.action !== "reply")
      return insert(r, result.action, "", scope, incoming);
    return insert(r, "contextual", result.body, scope, incoming);
  }
  const phrases = templates(c);
  const allowed = Object.keys(phrases).filter(
    (k) =>
      !rows(
        "SELECT id FROM replies WHERE channel=? AND thread=? AND kind=? AND phase IN ('sent','sending','resolved')",
        r.channel,
        r.thread,
        k,
      ).length &&
      !h.some(
        (m) =>
          m.direction === "out" &&
          m.body === phrases[k as keyof typeof phrases],
      ),
  );
  const beds = normalize(incoming).match(
    /(?:^|\s)(\d{1,2})\s*(?:bedrooms?|br\b|phong ngu|pn\b|спал|quartos)/,
  );
  const tooSmall = beds && Number(beds[1]) < c.bedrooms;
  let kind: string | undefined = routineIntent(incoming);
  if (tooSmall && kind && allowed.includes(kind)) kind = "needs";
  if (!kind || !allowed.includes(kind)) return;
  const body = phrases[kind as keyof typeof phrases];
  if (!body) return;
  return insert(r, kind, body, scope, incoming);
}
export function claimReply(id: string, raw: unknown, c: Config) {
  const r = request.parse(raw);
  return transaction(() => {
    const a = rows<Reply>(
      "SELECT * FROM replies WHERE id=? AND phase='ready'",
      id,
    )[0];
    const ctx = context(r, c);
    if (
      !a ||
      !ctx?.active ||
      held(r) ||
      bind(ctx.scope, a.kind, a.body) !== a.scope ||
      a.head !== r.head ||
      a.thread !== r.thread ||
      a.channel !== r.channel ||
      a.agent !== r.agent ||
      Date.now() - Date.parse(a.at) > 30000 ||
      (r.model ? contextualBoundary(ctx.incoming) : boundary(ctx.incoming)) ||
      unsafe(ctx.incoming) ||
      (r.model
        ? a.kind !== (r.model === "agent" ? "agent" : "contextual") ||
          !!outboundRisk(a.body)
        : !Object.values(templates(c)).includes(a.body))
    )
      throw Error("reply changed");
    if (
      !run(
        "UPDATE replies SET phase='sending' WHERE id=? AND phase='ready'",
        id,
      )
    )
      throw Error("already claimed");
    event("auto-claim", id, a.kind);
    return { body: a.body };
  });
}

export function finishReply(id: string, receipt?: string) {
  return transaction(() => {
    const r = rows<Reply>("SELECT * FROM replies WHERE id=?", id)[0];
    if (!r || !["review", "sending"].includes(r.phase))
      throw Error("already handled");
    if (receipt !== undefined) {
      if (r.phase !== "sending" || !/^ui-[a-f0-9]{32}$/.test(receipt))
        throw Error("invalid receipt");
      const msg = rows<{ body: string; direction: string }>(
        "SELECT body,direction FROM messages WHERE channel=? AND thread=? AND externalId=?",
        r.channel,
        r.thread,
        receipt,
      )[0];
      if (msg && (msg.body !== r.body || msg.direction !== "out"))
        throw Error("receipt changed");
      if (!msg)
        run(
          "INSERT INTO messages VALUES(?,?,?,?,?,'out',?,NULL,NULL)",
          r.channel,
          r.thread,
          receipt,
          r.agent,
          now(),
          r.body,
        );
    }
    run(
      "UPDATE replies SET phase=?,receipt=? WHERE id=?",
      receipt ? "sent" : "resolved",
      receipt || null,
      id,
    );
    event(receipt ? "auto-sent" : "owner-handled", id, r.kind);
  });
}
