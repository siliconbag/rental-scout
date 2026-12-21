import type { BrowserContext, Page } from "playwright";
import {
  chat,
  compare,
  market,
  Hold,
  sites,
  type Site,
  type Channel,
  type View,
} from "./sites.ts";

export type Post = (op: string, data?: object) => Promise<unknown>;
type Status = {
  mode: string;
  language: string;
  channels: string[];
  ai: boolean;
  cards: { id: string; title: string; viewed: boolean; archived: boolean }[];
  approved: {
    id: string;
    channel: string;
    thread: string;
    agent: string;
    head: string;
    body: string;
    card: string;
  }[];
};
type Grant = {
  mcp: boolean;
  shared: View["turns"];
  version: string;
  page: Page;
  view: View;
  card: string;
  ai: boolean;
  expires: number;
  note: string;
  busy: boolean;
};
export class Controller {
  mcpEnabled = false;
  context: BrowserContext;
  post: Post;
  pages = new Map<Site, Page>();
  grants = new Map<Channel, Grant>();
  previews = new Map<Channel, View>();
  notes = new Map<Channel, string>();
  results: Awaited<ReturnType<typeof market>> = [];
  constructor(context: BrowserContext, post: Post) {
    this.context = context;
    this.post = post;
  }
  async status() {
    return (await this.post("browserStatus")) as Status;
  }
  async summary() {
    const s = await this.status();
    const sessions = (["zalo", "messenger"] as Channel[]).map((channel) => {
      let g = this.grants.get(channel);
      if (
        g &&
        (s.mode === "paused" ||
          !s.channels.includes(channel) ||
          Date.now() >= g.expires)
      ) {
        this.stop(channel, "expired");
        g = undefined;
      }
      const pending =
        g &&
        s.approved.find(
          (x) =>
            x.channel === channel &&
            x.thread === g.view.thread &&
            x.card === g.card &&
            x.agent === g.view.agent &&
            x.head === g.view.head,
        );
      return {
        channel,
        name: g?.view.agent,
        mcp: g?.mcp,
        card: g?.card,
        note: g?.note || this.notes.get(channel),
        expires: g?.expires,
        pending,
      };
    });
    return { ...s, approved: undefined, sessions, mcpEnabled: this.mcpEnabled };
  }
  stop(channel: Channel, note = "stopped") {
    this.grants.delete(channel);
    this.previews.delete(channel);
    this.notes.set(channel, note);
  }
  stopAll() {
    this.stop("zalo");
    this.stop("messenger");
    this.results = [];
  }
  async open(site: Site) {
    if (!Object.hasOwn(sites, site)) throw new Hold("layout");
    if (site !== "marketplace") this.stop(site);
    let page = this.pages.get(site);
    if (!page || page.isClosed()) {
      page = await this.context.newPage();
      this.pages.set(site, page);
      page.on("close", () => {
        if (site !== "marketplace") this.stop(site);
      });
      page.on("framenavigated", (f) => {
        if (
          site !== "marketplace" &&
          f === page?.mainFrame() &&
          this.grants.has(site)
        )
          this.stop(site, "changed");
      });
      await page.goto(sites[site], { waitUntil: "commit", timeout: 30000 });
    }
    await page.bringToFront();
  }
  page(site: Site) {
    const page = this.pages.get(site);
    if (!page || page.isClosed()) throw new Hold("login");
    return page;
  }
  async preview(ch: Channel) {
    this.stop(ch);
    const s = await this.status();
    if (s.mode === "paused" || !s.channels.includes(ch))
      throw new Hold("policy");
    const v = await chat(this.page(ch), ch);
    if (v.draft) throw new Hold("busy");
    this.previews.set(ch, v);
    return { agent: v.agent, turns: v.turns, thread: v.thread };
  }
  ensure(g: Grant) {
    if (
      this.grants.get(g.view.channel) !== g ||
      g.expires <= Date.now() ||
      g.page.isClosed()
    )
      throw new Hold("expired");
  }
  async handoff(
    ch: Channel,
    card: string,
    ai: boolean,
    history: boolean,
    manual?: string,
    mcp = false,
    newTitle = "",
  ) {
    const previous = this.previews.get(ch);
    if (!previous) throw new Hold("changed");
    const page = this.page(ch);
    const s = await this.status();
    if (
      s.mode === "paused" ||
      !s.channels.includes(ch) ||
      !(
        s.cards.some((x) => x.id === card) ||
        (!card && newTitle.trim() && s.mode === "search")
      )
    )
      throw new Hold("policy");
    await page.evaluate(() => {
      const win = window as Window & {
        scoutTouched?: boolean;
        scoutWatch?: AbortController;
        scoutEnter?: boolean;
      };
      win.scoutWatch?.abort();
      win.scoutWatch = new AbortController();
      win.scoutEnter = false;
      win.scoutTouched = false;
      for (const name of [
        "pointerdown",
        "keydown",
        "wheel",
        "paste",
        "touchstart",
        "visibilitychange",
      ]) {
        window.addEventListener(
          name,
          (e) => {
            if (
              !e.isTrusted ||
              (name === "visibilitychange" && document.hidden)
            )
              return;
            if (
              win.scoutEnter &&
              e instanceof KeyboardEvent &&
              e.key === "Enter"
            ) {
              win.scoutEnter = false;
              return;
            }
            win.scoutTouched = true;
          },
          { capture: true, signal: win.scoutWatch.signal },
        );
      }
    });
    const v = await chat(page, ch);
    if (
      this.previews.get(ch) !== previous ||
      compare(previous, v).length ||
      JSON.stringify(v.turns) !== JSON.stringify(previous.turns)
    )
      throw new Hold("changed");
    const initial = history
      ? v.turns.map((t) => ({ ...t }))
      : [{ ...v.turns.at(-1)! }];
    if (
      !history &&
      initial[0].direction === "?" &&
      (manual === "in" || manual === "out")
    )
      initial[0].direction = manual;
    if (!card) {
      card = (await this.post("browserNew", {
        title: newTitle,
        agent: v.agent,
      })) as string;
      if (this.previews.get(ch) !== previous) throw new Hold("expired");
    }
    const g: Grant = {
      mcp: this.mcpEnabled && mcp,
      shared: [],
      version: crypto.randomUUID(),
      page,
      view: v,
      card,
      ai,
      expires: Date.now() + 3600000,
      busy: true,
      note: "sync",
    };
    this.grants.set(ch, g);
    this.previews.delete(ch);
    try {
      await this.sync(g, initial);
    } catch (e) {
      if (this.grants.get(ch) === g) this.stop(ch, "review");
      throw e;
    } finally {
      g.busy = false;
    }
  }
  async sync(g: Grant, turns: View["turns"]) {
    this.ensure(g);
    if (!turns.length) return;
    if (turns.some((x) => !x.body || x.direction === "?"))
      throw new Hold("ambiguous");
    const { channel, agent, thread } = g.view;
    const end = Date.now();
    const items = turns.map((x, i) => ({
      ...x,
      card: g.card,
      channel,
      agent,
      thread,
      at: new Date(end - turns.length + 1 + i).toISOString(),
    }));
    const result = (await this.post("browserSync", { items, ai: g.ai })) as {
      received: number;
      ai: string;
    };
    g.shared = [...g.shared, ...turns].slice(-12);
    g.version = crypto.randomUUID();
    g.note = result.ai === "off" ? "watch" : result.ai;
  }
  async tick(ch: Channel) {
    const g = this.grants.get(ch);
    if (!g || g.busy) return;
    g.busy = true;
    try {
      this.ensure(g);
      const s = await this.status();
      if (s.mode === "paused" || !s.channels.includes(ch))
        throw new Hold("policy");
      this.ensure(g);
      const v = await chat(g.page, ch);
      const delta = compare(g.view, v);
      if (delta.some((x) => x.direction === "out")) throw new Hold("changed");
      await this.sync(g, delta);
      g.view = v;
    } catch (e) {
      if (this.grants.get(ch) === g)
        this.stop(ch, e instanceof Hold ? e.message : "review");
    } finally {
      g.busy = false;
    }
  }
  async deliver(ch: Channel, id: string, exact: string) {
    const g = this.grants.get(ch);
    if (!g || g.busy) throw new Hold("busy");
    g.busy = true;
    let claimed = false;
    try {
      const a = (await this.summary()).sessions.find(
        (x) => x.channel === ch,
      )?.pending;
      if (!a || a.id !== id || a.body !== exact) throw new Hold("changed");
      const { id: actionId, ...scope } = a;
      const verify = async (draft = "") => {
        this.ensure(g);
        const current = await chat(g.page, ch);
        if (compare(g.view, current, draft).length) throw new Hold("changed");
        this.ensure(g);
      };
      await verify();
      claimed = true;
      const ok = (await this.post("browserClaim", { id: actionId, scope })) as {
        body: string;
      };
      if (ok.body !== exact) throw new Hold("changed");
      await verify();
      const input = g.page.locator(g.view.editor).filter({ visible: true });
      await input.fill(exact, { timeout: 2500 });
      await verify(exact);
      await input.evaluate((el) => {
        const w = window as Window & {
          scoutEnter?: boolean;
          scoutTouched?: boolean;
        };
        if (w.scoutTouched || document.activeElement !== el)
          throw Error("editor changed");
        w.scoutEnter = true;
      });
      this.ensure(g);
      await g.page.keyboard.press("Enter");
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 450));
        this.ensure(g);
        const next = await chat(g.page, ch);
        if (next.draft) continue;
        const delta = compare(g.view, next);
        if (!delta.length) continue;
        if (
          delta.length !== 1 ||
          delta[0].body !== exact ||
          delta[0].direction !== "out"
        )
          break;
        await this.post("receipt", { id: a.id, receipt: delta[0].externalId });
        g.view = next;
        g.shared = [...g.shared, ...delta].slice(-12);
        g.version = crypto.randomUUID();
        g.note = "sent";
        return;
      }
      throw new Hold("uncertain");
    } catch (e) {
      const reason = claimed
        ? "uncertain"
        : e instanceof Hold
          ? e.message
          : "review";
      if (this.grants.get(ch) === g) this.stop(ch, reason);
      throw new Hold(reason);
    } finally {
      g.busy = false;
    }
  }
  async scan() {
    if ((await this.status()).mode !== "search") throw new Hold("policy");
    this.results = await market(this.page("marketplace"));
    return this.results.map((x) => ({
      id: x.externalId,
      title: x.title,
      description: x.description,
    }));
  }
  async importMarket(ids: string[]) {
    const selected = this.results.filter((x) => ids.includes(x.externalId));
    this.results = [];
    if (!selected.length) throw new Hold("layout");
    return this.post("browserMarket", { items: selected });
  }
}
