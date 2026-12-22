import { sendVerified } from "./send.ts";
import type { Page } from "playwright";
import type { Post } from "./controller.ts";
import { chat, Hold, threadKey, type Channel, type View } from "./sites.ts";
import { normalize } from "../../lib/model.ts";

export type Options = {
  minutes: number;
  discover: boolean;
  include: string[];
  exclude: string[];
  mcp: boolean;
  ai: boolean;
  autoReply?: boolean;
  composeAI?: boolean;
  agentReplies?: boolean;
};
type Head = Pick<View, "thread" | "agent" | "head"> & {
  body: string;
  direction: string;
  card: string | null;
};
type Roster = { threads: Head[]; blocked: string[]; contacts: string[] };
type Plan = { id: string; body: string; phase: "review" | "ready" };
type Delegation = { phase: "delegate"; binding: string; facts: object };
type Entry = {
  pending?: { token: string; scope: object; binding: string; facts: object };
  version: string;
  shared: View["turns"];
  view: Pick<View, "thread" | "agent" | "head">;
  card?: string;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Keep snippets in the page. Return only row identity and a local match flag.
// Re-resolve the row and check the editor in the same task as each click.
async function sidebar(
  page: Page,
  channel: Channel,
  action: "top" | "rows" | "open" | "next",
  target?: { id: string; name: string },
) {
  const result = await page.evaluate(
    ({ channel, action, target }) => {
      const z = channel === "zalo";
      const valid = (u: URL) =>
        u.protocol === "https:" &&
        !u.port &&
        !u.username &&
        !u.password &&
        (z
          ? u.hostname === "chat.zalo.me"
          : /^(www\.)?facebook\.com$/.test(u.hostname)
            ? /^\/messages\/(?:(?:e2ee\/)?t\/[\w.-]+\/?)?$/.test(u.pathname)
            : /^(www\.)?messenger\.com$/.test(u.hostname) &&
              /^\/(?:(?:e2ee\/)?t\/[\w.-]+\/?)?$/.test(u.pathname));
      if (!valid(new URL(location.href))) return { error: "login" };
      const visible = (e: HTMLElement) =>
        !!e.getClientRects().length &&
        getComputedStyle(e).visibility !== "hidden";
      const nodes = (sel: string) =>
        Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(visible);
      if (
        nodes(
          "input[type=password],[role=alertdialog],[role=dialog][aria-modal=true]",
        ).length ||
        (z &&
          /Bạn đang mở Zalo trên một Tab khác|Nhấn kích hoạt để sử dụng trên Tab này/.test(
            document.body.innerText,
          ))
      )
        return { error: "login" };
      if (
        (window as Window & { scoutTouched?: boolean }).scoutTouched !==
          false ||
        nodes(
          z ? "#richInput" : '[role="textbox"][contenteditable="true"]',
        ).some((e) => e.innerText.trim())
      )
        return { error: "busy" };
      const elements = nodes(
        z ? "#conversationList [anim-data-id]" : 'a[href*="/t/"]',
      ).filter(
        (e) =>
          !e.closest(
            "[role=log],[role=dialog],[role=main] [role=row] [role=log]",
          ),
      );
      const list = elements.flatMap((e) => {
        const u = e instanceof HTMLAnchorElement ? new URL(e.href) : null;
        if (
          !z &&
          (!u ||
            !valid(u) ||
            u.origin !== location.origin ||
            !e.closest(
              '[role=navigation],[role=grid],[role=list],nav,[aria-label="Chats"]',
            ))
        )
          return [];
        const id = z
          ? e.getAttribute("anim-data-id")
          : u?.pathname.match(/\/t\/([\w.-]+)\/?$/)?.[1];
        const name = (
          z
            ? e.querySelector(".conv-item-title__name")?.textContent
            : e.querySelector("[dir=auto]")?.textContent ||
              e.innerText.trim().split("\n")[0]
        )
          ?.trim()
          .replace(/\s+/g, " ");
        if (!id || !name || name.length > 200) return [];
        const group =
          !!e.closest('[data-group="true"],[data-type="group"]') ||
          !!e.querySelector(
            '.group-avatar,.avatar-group,[data-group="true"],[aria-label*="Group chat" i],[aria-label*="Nhóm"],[aria-label*="Групповой"]',
          );
        const hint = e.innerText
          .normalize("NFKD")
          .replace(/\p{M}/gu, "")
          .replace(/đ/gi, "d")
          .toLowerCase()
          .replace(/\s+/g, " ");
        const rental =
          /\b(?:bds|bat dong san|moi gioi nha|thue (?:nha|can ho|villa|biet thu|phong)|nha cho thue|trieu\/thang|real estate|realtor|rental agent|(?:house|villa|apartment|home|flat) (?:for rent|rental)|rent (?:a |the )?(?:house|villa|apartment|flat))\b|ри[еэ]лтор|недвижимост|(?:сдам|аренда|сдается) (?:дом|квартир|вилл)/u.test(
            hint,
          );
        return [{ e, id, name, rental, group }];
      });
      if (!list.length) return { error: "layout" };
      if (action === "open") {
        const selected = list.filter(
          (x) => x.id === target?.id && x.name === target?.name && !x.group,
        );
        if (selected.length !== 1) return { error: "changed" };
        (
          selected[0].e.querySelector<HTMLElement>(".conv-item") ||
          selected[0].e
        ).click();
      }
      let moved = false;
      if (action === "top" || action === "next") {
        let root = list[0].e.parentElement;
        while (
          root &&
          !(
            root.scrollHeight > root.clientHeight + 1 &&
            /auto|scroll|overlay/.test(getComputedStyle(root).overflowY)
          )
        )
          root = root.parentElement;
        if (root) {
          const before = root.scrollTop;
          root.scrollTop =
            action === "top"
              ? 0
              : before + Math.max(1, root.clientHeight * 0.8);
          moved = root.scrollTop !== before;
        }
      }
      return {
        moved,
        rows: list
          .filter((x) => !x.group)
          .map(({ id, name, rental }) => ({ id, name, rental })),
      };
    },
    { channel, action, target },
  );
  if (result.error || !result.rows) throw new Hold(result.error || "layout");
  return { rows: result.rows, moved: result.moved };
}

export class RentalWatch {
  channel: Channel;
  page: Page;
  post: Post;
  options: Options;
  entries = new Map<string, Entry>();
  private stopped = false;
  busy = false;
  next = 0;
  last = 0;
  checked = 0;
  private observed = new Set<string>();
  sent = 0;
  decisions = 0;
  received = 0;
  review = 0;
  issues = new Set<string>();
  constructor(channel: Channel, page: Page, post: Post, options: Options) {
    this.channel = channel;
    this.page = page;
    this.post = post;
    this.options = options;
  }
  cancel() {
    this.stopped = true;
    this.entries.clear();
  }
  private ensure() {
    if (this.stopped || this.page.isClosed()) throw new Hold("expired");
  }
  summary() {
    const { minutes, mcp } = this.options;
    return {
      minutes,
      mcp,
      autoReply: this.options.autoReply,
      composeAI: this.options.composeAI,
      agentReplies: this.options.agentReplies,
      sent: this.sent,
      decisions: this.decisions,
      busy: this.busy,
      next: this.next,
      last: this.last,
      checked: this.checked,
      received: this.received,
      review: this.review,
      issues: [...this.issues],
    };
  }
  private async opened(thread: string, name: string) {
    let previous: View | undefined;
    for (let n = 0; n < 14; n++) {
      await wait(250);
      this.ensure();
      let v: View;
      try {
        v = await chat(this.page, this.channel, 500);
      } catch (e) {
        if (e instanceof Hold && e.message === "layout") continue;
        throw e;
      }
      if (v.focused || v.draft) throw new Hold("busy");
      if (v.thread !== thread || v.agent !== name) continue;
      if (
        previous &&
        previous.head === v.head &&
        JSON.stringify(previous.turns) === JSON.stringify(v.turns)
      )
        return v;
      previous = v;
    }
    throw new Hold("changed");
  }
  private async record(v: View, old?: Head) {
    const { thread, agent, channel } = v;
    let head = v.head;
    const i = old ? v.turns.findIndex((t) => t.externalId === old.head) : -1;
    if (
      old &&
      i >= 0 &&
      (v.turns[i].direction !== old.direction || v.turns[i].body !== old.body)
    )
      throw new Hold("changed");
    // A missing cursor means the UI may have omitted intermediate messages.
    if (old && i < 0) this.review++;
    const turns = i >= 0 ? v.turns.slice(i + 1) : v.turns.slice(-12);
    const usable = (t: View["turns"][number]) =>
      t.direction !== "?" && !!t.body && t.body.length <= 8000;
    if (!usable(v.turns.at(-1)!)) throw new Hold("ambiguous");
    const fresh = turns.filter(usable);
    if (fresh.length !== turns.length) this.review++;
    let received = 0;
    const start = Date.now() - fresh.length;
    for (let offset = 0; offset < fresh.length; offset += 12) {
      this.ensure();
      const items = fresh.slice(offset, offset + 12).map((x, j) => ({
        ...x,
        agent,
        channel,
        thread,
        at: new Date(start + offset + j).toISOString(),
      }));
      const result = (await this.post("browserSync", {
        items,
        monitor: true,
        ai: this.options.ai && offset + 12 >= fresh.length,
      })) as { received: number; ai: string };
      this.received += result.received;
      received += result.received;
      if (result.ai === "review") this.review++;
    }
    this.ensure();
    let pending: Entry["pending"];
    // Baseline every chat once per grant. Never answer an inbox backlog,
    // an incomplete chunk, a missing cursor or a turn answered from a phone.
    if (
      this.options.autoReply &&
      old &&
      i >= 0 &&
      this.observed.has(thread) &&
      received > 0 &&
      received === turns.length &&
      turns.at(-1)?.direction === "in"
    ) {
      const scope = {
        channel,
        thread,
        agent,
        head,
        since: old.head,
        included: this.options.include.some((n) => n.trim() === agent),
        model: this.options.agentReplies
          ? "agent"
          : this.options.composeAI
            ? "compose"
            : false,
      };
      const plan = (await this.post("browserPlanReply", { scope })) as
        Plan | Delegation | undefined;
      this.ensure();
      if (
        plan?.phase === "delegate" &&
        this.options.agentReplies &&
        turns.length <= 12
      ) {
        pending = {
          token: crypto.randomUUID(),
          scope,
          binding: plan.binding,
          facts: plan.facts,
        };
      } else if (plan?.phase === "review") {
        this.decisions++;
        this.review++;
      } else if (plan?.phase === "ready" && plan.body) {
        v = await this.deliver(v, plan, scope);
        head = v.head;
      }
    }
    this.observed.add(thread);
    if (this.options.mcp) {
      const shared = v.turns.slice(-12).filter(usable);
      const prior = this.entries.get(thread);
      const card = old?.head === head ? old.card || undefined : undefined;
      const version =
        prior &&
        prior.card === card &&
        JSON.stringify(prior.shared) === JSON.stringify(shared)
          ? prior.version
          : crypto.randomUUID();
      this.entries.set(thread, {
        shared,
        version,
        pending:
          pending || (version === prior?.version ? prior.pending : undefined),
        view: { thread, agent, head },
        card,
      });
    }
    this.checked++;
  }
  private async deliver(v: View, plan: Plan, scope: object) {
    const { next } = await sendVerified(
      this.page,
      v,
      plan.body,
      () => this.ensure(),
      async () =>
        (await this.post("browserClaimReply", { id: plan.id, scope })) as {
          body: string;
        },
      (receipt) => this.post("browserReceipt", { id: plan.id, receipt }),
    );
    this.ensure();

    this.sent++;
    return next;
  }
  async answer(thread: string, token: string, proposal: object) {
    if (
      !this.options.agentReplies ||
      !this.options.mcp ||
      !this.options.autoReply ||
      this.busy
    )
      throw new Hold("policy");
    const e = (await this.sharedEntries())?.get(thread);
    this.ensure();
    if (
      !e?.pending ||
      this.busy ||
      e.pending.token !== token ||
      this.entries.get(thread) !== e
    )
      throw new Hold("changed");
    this.busy = true;
    try {
      const { scope, binding } = e.pending;
      // Resolve from the service list again. The client never supplies a URL or selector.
      for await (const rows of this.inbox()) {
        const row = rows.find(
          (x) =>
            threadKey(this.channel, x.id) === thread && x.name === e.view.agent,
        );
        if (!row) continue;
        this.ensure();
        await sidebar(this.page, this.channel, "open", row);
        const v = await this.opened(thread, row.name);
        this.ensure();
        if (
          v.head !== e.view.head ||
          JSON.stringify(v.turns.slice(-12)) !== JSON.stringify(e.shared)
        )
          throw new Hold("changed");
        e.pending = undefined;
        const plan = (await this.post("browserPlanReply", {
          scope,
          agent: { binding, proposal },
        })) as Plan | undefined;
        this.ensure();
        if (plan?.phase === "review") {
          this.decisions++;
          return { state: "review" };
        }
        if (plan?.phase !== "ready") return { state: "skipped" };
        const next = await this.deliver(v, plan, scope);
        e.shared = next.turns.slice(-12);
        e.view.head = next.head;
        e.version = crypto.randomUUID();
        return { state: "sent" };
      }
      throw new Hold("changed");
    } finally {
      this.busy = false;
    }
  }
  private async *inbox() {
    const step = (action: "top" | "rows" | "next") => {
      this.ensure();
      return sidebar(this.page, this.channel, action);
    };
    if ((await step("top")).moved) await wait(350);
    let bottom = false;
    for (let n = 0; n < 500; n++) {
      yield (await step("rows")).rows;
      if ((await step("next")).moved) bottom = false;
      else if (bottom) return;
      else bottom = true;
      await wait(400);
    }
    this.review++;
  }
  async sharedEntries() {
    if (!this.options.mcp || this.busy || this.stopped) return;
    try {
      const roster = (await this.post("browserRoster", {
        channel: this.channel,
      })) as Roster;
      this.ensure();
      await sidebar(this.page, this.channel, "rows");
      this.ensure();
      if (this.busy) return;
      const latest = new Map(roster.threads.map((t) => [t.thread, t]));
      return new Map(
        [...this.entries].filter(([thread, e]) => {
          const t = latest.get(thread);
          if (
            !t ||
            t.head !== e.view.head ||
            t.agent !== e.view.agent ||
            roster.blocked.includes(normalize(t.agent))
          )
            return false;
          if ((t.card || undefined) !== e.card) {
            e.pending = undefined;
            e.version = crypto.randomUUID();
            e.card = t.card || undefined;
          }
          return true;
        }),
      );
    } catch {
      return;
    }
  }
  async poll(force = false) {
    if (this.busy || (!force && Date.now() < this.next)) return;
    this.busy = true;
    this.checked = this.received = this.review = 0;
    this.issues.clear();
    try {
      const channel = this.channel;
      const roster = (await this.post("browserRoster", { channel })) as Roster;
      this.ensure();
      const known = new Map(roster.threads.map((t) => [t.thread, t]));
      const denied = new Set([
        ...roster.blocked,
        ...this.options.exclude.map(normalize),
      ]);
      const include = new Set(this.options.include.map(normalize));
      const contacts = new Set(roster.contacts);
      const visited = new Set<string>();
      const good = new Set<string>();
      for await (const rows of this.inbox()) {
        for (const row of rows) {
          const thread = threadKey(channel, row.id);
          const old = known.get(thread);
          const name = normalize(row.name);
          if (visited.has(thread) || !name || denied.has(name)) continue;
          visited.add(thread);
          if (old && old.agent !== row.name) {
            this.issues.add(old.agent);
            this.review++;
            continue;
          }
          if (
            !old &&
            !include.has(name) &&
            !(this.options.discover && (row.rental || contacts.has(name)))
          )
            continue;
          const before = this.review;
          try {
            this.ensure();
            await sidebar(this.page, channel, "open", row);
            const v = await this.opened(thread, row.name);
            await this.record(v, old);
            good.add(thread);
          } catch (e) {
            if (
              !(e instanceof Hold) ||
              !["changed", "ambiguous"].includes(e.message)
            )
              throw e;
            this.review++;
          }
          if (this.review > before) this.issues.add(row.name);
        }
      }
      this.ensure();
      for (const old of known.values()) {
        if (!visited.has(old.thread) && !denied.has(normalize(old.agent))) {
          this.issues.add(old.agent);
          this.review++;
        }
      }
      for (const key of this.entries.keys())
        if (!good.has(key)) this.entries.delete(key);
      this.last = Date.now();
      this.next = this.last + this.options.minutes * 60000;
    } finally {
      this.busy = false;
    }
  }
}
