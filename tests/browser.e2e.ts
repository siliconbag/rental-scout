import { test, after, before } from "node:test";
import { strict as assert } from "node:assert";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Controller as BrowserController } from "../scripts/browser/controller.ts";

const folder = mkdtempSync(join(tmpdir(), "local-scout-"));
process.env.SCOUT_CONFIG = "config/default.json";
process.env.SCOUT_DATA = folder;
process.env.SCOUT_MODEL = "";
process.env.SCOUT_AI_KEY = "";
process.env.SCOUT_AI_URL = "https://example.invalid";
process.env.SCOUT_SEND = "false";
const { Controller } = await import("../scripts/browser/controller.ts");
const { chat, sites, allowed } = await import("../scripts/browser/sites.ts");
assert.equal((await import("../lib/model.ts")).dir, folder);
const { panel } = await import("../scripts/browser/panel.ts");
const { command } = await import("../lib/api.ts");
const { ingest, db, cards } = await import("../lib/store.ts");
const { config } = await import("../lib/model.ts");
const { actions, history, approve, propose } =
  await import("../lib/workflow.ts");
let browser: Browser,
  ctx: BrowserContext,
  c: BrowserController,
  control: Page,
  id: string;
const tenant = { name: "owner", owner: true };
const zalo = `<div anim-data-id="sample"><div class="conv-item selected"><span class="conv-item-title__name">Demo broker</span></div></div>
<div id="bb_msg_id_a"><span data-qid="x@1_1_sample">Sample question</span></div>
<div id="richInput" contenteditable="true" style="min-height:32px"></div>
<script>const input=document.querySelector("#richInput");input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();const msg=document.createElement("div");msg.id="bb_msg_id_sent";const s=document.createElement("span");s.setAttribute("data-qid","x@2_0_sample");s.textContent=input.innerText;msg.append(s);input.before(msg);input.innerText=""}}</script>`;
const messenger = `<div role="log" aria-label="Messages with Example"><div role="row" aria-label="Example:"><span dir="auto">Sample</span></div></div><div contenteditable="true" role="textbox" style="min-height:32px"></div>`;
before(async () => {
  browser = await chromium.launch({ headless: true });
  ctx = await browser.newContext({ serviceWorkers: "block" });
  ctx.setDefaultTimeout(4000);
  await ctx.route("**/*", (r) => {
    const url = r.request().url();
    const body =
      url === sites.zalo
        ? zalo
        : url === sites.messenger + "t/sample/"
          ? messenger
          : url === sites.marketplace
            ? '<a href="/marketplace/item/000000/">Monthly rate pending<br>4 bedroom example</a>'
            : null;
    return body ? r.fulfill({ contentType: "text/html", body }) : r.abort();
  });
  c = new Controller(ctx, async (op, params) =>
    command({ op, ...params }, tenant),
  );
  ingest("test", [{ title: "Sample house", externalId: "example" }], config());
  id = cards()[0].id;
  control = await ctx.newPage();
  await panel(control, c, "http://127.0.0.1:3000", "en");
});
after(async () => {
  await browser?.close();
  db().close();
  rmSync(folder, { recursive: true, force: true });
});
test("control panel opens one Zalo tab and shows preview only", async () => {
  const open = control.getByText("Open tab", { exact: true }).first();
  await open.click();
  await control.waitForFunction(() => document.querySelector("section"));
  for (let tries = 0; tries < 100 && !c.pages.has("zalo"); tries++)
    await new Promise((r) => setTimeout(r, 10));
  const tab = c.page("zalo");
  await tab.waitForSelector("#richInput");
  await c.open("zalo");
  assert.equal(ctx.pages().length, 2);
  await control.bringToFront();
  assert.equal(
    await tab.evaluate(() => typeof (window as any).scout),
    "undefined",
  );
  await control.getByText("Review chat").first().click();
  await control.getByText(/Sample question/).waitFor();
  const v = await chat(tab, "zalo");
  assert.equal(history("zalo", v.thread).length, 0);
  await control.locator("article select").first().selectOption(id);
  await control.getByText("Hand over this chat").click();
  await control.waitForTimeout(400);
  assert.equal(c.grants.size, 1, await control.locator("#notice").innerText());
  assert.equal(history("zalo", v.thread).length, 1);
  await c.tick("zalo");
  assert.equal(history("zalo", v.thread).length, 1);
});
test("new incoming turn, wrong payload refused, exact approved text sent once", async () => {
  const tab = c.page("zalo");
  await tab.evaluate(() =>
    document
      .getElementById("richInput")!
      .insertAdjacentHTML(
        "beforebegin",
        '<div id="bb_msg_id_b"><span data-qid="x@2_1_sample">Available?</span></div>',
      ),
  );
  await c.tick("zalo");
  const g = c.grants.get("zalo")!;
  assert.equal(history("zalo", g.view.thread).length, 2);
  const body = "Sample reply";
  const action = propose(
    {
      channel: "zalo",
      card: id,
      revision: 1,
      body,
      thread: g.view.thread,
      agent: g.view.agent,
      kind: "question",
    },
    config(),
  );
  approve(action, config());
  const { id: _, ...scope } = (await c.summary()).sessions[0].pending!;
  await assert.rejects(
    command(
      { op: "browserClaim", id: action, scope: { ...scope, body: "Other" } },
      tenant,
    ),
  );
  await c.deliver("zalo", action, body);
  assert.equal(actions()[0].state, "sent");
  assert.equal(history("zalo", g.view.thread).at(-1)?.body, body);
  await assert.rejects(c.deliver("zalo", action, body));
  assert.equal(await tab.locator("#bb_msg_id_sent").count(), 1);
});
test("Zalo deactivation, user draft and thread switch stop automation", async () => {
  const tab = c.page("zalo");
  await tab.evaluate(() =>
    document.body.insertAdjacentHTML(
      "beforeend",
      "<aside>Nhấn kích hoạt để sử dụng trên Tab này</aside>",
    ),
  );
  await assert.rejects(c.preview("zalo"), /layout/);
  await tab.evaluate(() => document.querySelector("aside")?.remove());
  await tab.fill("#richInput", "personal draft");
  await assert.rejects(c.preview("zalo"), /busy/);
  await tab.fill("#richInput", "");
  await control.bringToFront();
  await c.preview("zalo");
  await c.handoff("zalo", id, false, false);
  await tab.evaluate(() =>
    document
      .querySelector("[anim-data-id]")
      ?.setAttribute("anim-data-id", "other"),
  );
  await c.tick("zalo");
  assert.equal(c.grants.size, 0);
});
test("Messenger is scoped by URL and conversation, owner revocation takes effect", async () => {
  assert.equal(
    allowed("messenger", "https://example.invalid/t/sample/"),
    false,
  );
  const tab = await ctx.newPage();
  c.pages.set("messenger", tab);
  await tab.goto(sites.messenger + "t/sample/");
  await control.bringToFront();
  const preview = await c.preview("messenger");
  assert.equal(preview.turns[0].direction, "in");
  await c.handoff("messenger", id, false, false);
  assert.equal(c.grants.size, 1);
  await control.getByText("Take back all").click();
  await control.waitForTimeout(100);
  assert.equal(c.grants.size, 0);
  await c.tick("messenger");
  assert.equal(history("messenger", preview.thread).length, 1);
});
test("Marketplace imports selected cards only and leaves rate open", async () => {
  await c.open("marketplace");
  await c.page("marketplace").waitForSelector("a");
  const [item] = await c.scan();
  assert.equal(cards().length, 1);
  await c.importMarket([item.id]);
  assert.equal(cards().length, 2);
  assert.equal(
    cards().find((x) => x.source === "marketplace")?.price,
    undefined,
  );
});
test("keyboard input revokes the grant, elapsed hours do not", async () => {
  const p = c.page("messenger");
  await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  await p.keyboard.press("Tab");
  await c.tick("messenger");
  assert.equal(c.grants.size, 0);
  await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  const clock = Date.now;
  try {
    Date.now = () => clock() + 7200000;
    await c.tick("messenger");
    assert.equal(c.grants.size, 1);
  } finally {
    Date.now = clock;
    c.stopAll();
  }
});
test("changed message before send blocks keyboard input and leaves approval unused", async () => {
  const p = c.page("messenger");
  const v = await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  const body = "Placeholder";
  const a = propose(
    {
      agent: v.agent,
      thread: v.thread,
      channel: "messenger",
      body,
      kind: "question",
      card: id,
      revision: 1,
    },
    config(),
  );
  approve(a, config());
  await p.evaluate(() =>
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML(
        "beforeend",
        '<div role="row" aria-label="Example:">Changed</div>',
      ),
  );
  await assert.rejects(c.deliver("messenger", a, body), /changed/);
  assert.equal(await p.getByRole("textbox").innerText(), "");
  assert.equal(actions().find((x) => x.id === a)?.state, "approved");
});
test("MCP can read only opt-in turns and propose a version-bound draft, never send", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } =
    await import("@modelcontextprotocol/sdk/inMemory.js");
  const { browserAgent } = await import("../scripts/browser/tools.ts");
  const server = browserAgent(c),
    client = new Client({ name: "example", version: "1" });
  const [one, two] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(one), client.connect(two)]);
  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map((t) => t.name).sort(), [
    "rental_draft",
    "rental_list",
    "rental_read",
    "rental_release",
    "rental_reply",
  ]);
  const call = (name: string, args: Record<string, string> = {}) =>
    client.callTool({ name, arguments: { channel: "messenger", ...args } });
  c.mcpEnabled = true;
  const tab = c.page("messenger");
  await tab.evaluate(() =>
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML(
        "beforeend",
        '<div role="row" aria-label="Example:">Latest only</div>',
      ),
  );
  await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  assert.equal((await call("rental_read")).isError, true);
  await tab.evaluate(() =>
    document
      .querySelector('[role="log"]')!
      .insertAdjacentHTML(
        "beforeend",
        '<div role="row" aria-label="Example:">New question</div>',
      ),
  );
  await c.preview("messenger");
  await c.handoff("messenger", "", false, false, "", true, "House from chat");
  const read = await call("rental_read");
  const view = JSON.parse((read.content as { text: string }[])[0].text);
  assert.deepEqual(view.turns, [{ direction: "in", body: "New question" }]);
  assert.equal(
    (await call("rental_draft", { version: "expired", body: "Sample?" }))
      .isError,
    true,
  );
  const drafted = await call("rental_draft", {
    version: view.version,
    body: "Sample?",
  });
  assert.ok(!drafted.isError);
  assert.equal(
    actions().find((x) => x.payload.body === "Sample?")?.state,
    "draft",
  );
  await call("rental_release");
  assert.equal((await call("rental_read")).isError, true);
  await client.close();
  await server.close();
});
const opts = {
  minutes: 5,
  discover: true,
  include: [],
  exclude: [],
  mcp: false,
  ai: false,
};
async function idle(ch: "zalo" | "messenger") {
  for (let i = 0; i < 200 && c.watches.get(ch)?.busy; i++)
    await new Promise((r) => setTimeout(r, 50));
  const w = c.watches.get(ch);
  assert.ok(
    w && !w.busy && w.last,
    JSON.stringify((await c.summary()).sessions.find((x) => x.channel === ch)),
  );
  return w;
}
const listZalo = `<div id="conversationList">
<div anim-data-id="a1"><div class="conv-item"><span class="conv-item-title__name">Broker A</span> Cho thuê nhà</div></div>
<div anim-data-id="a2"><div class="conv-item"><span class="conv-item-title__name">Broker B</span> Thanks</div></div>
<div anim-data-id="skip"><div class="conv-item"><span class="conv-item-title__name">Skip</span> Rental agent</div></div>
<div anim-data-id="friend"><div class="conv-item"><span class="conv-item-title__name">Family</span> Dinner</div></div>
<div anim-data-id="group" data-group="true"><div class="conv-item"><span class="conv-item-title__name">Group</span> Real estate</div></div>
</div><main></main><div id="richInput" contenteditable style="height:40px"></div>
<script>
window.opened=[];window.count=1;
document.querySelector("#conversationList").onclick=e=>{
 const row=e.target.closest("[anim-data-id]"),key=row.getAttribute("anim-data-id");
 opened.push(key);
 document.querySelector(".selected")?.classList.remove("selected");
 row.querySelector(".conv-item").classList.add("selected");
 document.querySelector("main").innerHTML=Array.from({length:key==="a1"?window.count:1},(_,i)=>'<div id="bb_msg_id_'+key+i+'"><span data-qid="x@'+i+'_1_'+key+'">'+key+' turn '+i+'</span></div>').join("");
};
</script>`;
test("panel monitors all rental chats across hours, discovers new ones and deduplicates after restart", async () => {
  c.stopAll();
  const p = c.page("zalo");
  await p.setContent(listZalo);
  await control.getByText("Take back all").click();
  await control.getByText("Monitor rentals").first().click();
  await control.locator("article textarea").first().fill("Broker B");
  await control.locator("article textarea").last().fill("Skip");
  await control.getByText("Start monitoring").click();
  await control.getByText("Stop monitoring").waitFor();
  const w = await idle("zalo");
  assert.deepEqual(await p.evaluate(() => (window as any).opened), [
    "a1",
    "a2",
  ]);
  assert.equal(w.received, 2);
  assert.equal(w.checked, 2);
  assert.equal(w.entries.size, 0);
  await c.tick("zalo");
  assert.equal(await p.evaluate(() => (window as any).opened.length), 2);
  await p.evaluate(() => {
    (window as any).count = 16;
    document.querySelector(
      "[anim-data-id=a1] .conv-item",
    )!.lastChild!.textContent = "OK";
    document
      .querySelector("#conversationList")!
      .insertAdjacentHTML(
        "beforeend",
        '<div anim-data-id="a3"><div class="conv-item"><span class="conv-item-title__name">Broker C</span> House for rent</div></div>',
      );
  });
  const clock = Date.now;
  try {
    Date.now = () => clock() + 7200000;
    await Promise.all([c.tick("zalo"), c.tick("zalo", true)]);
  } finally {
    Date.now = clock;
  }
  assert.equal(w.checked, 3);
  assert.equal(w.received, 16);
  const { threadKey } = await import("../scripts/browser/sites.ts");
  const h = history("zalo", threadKey("zalo", "a1"));
  assert.equal(h.length, 16);
  assert.equal(h.at(-1)?.body, "a1 turn 15");
  assert.equal(h.at(-1)?.card, null);
  await control.getByText("Stop monitoring").click();
  await control.getByText("Stop monitoring").waitFor({ state: "hidden" });
  assert.equal(c.watches.size, 0);
  await c.watch("zalo", { ...opts, discover: false });
  const again = await idle("zalo");
  assert.equal(again.checked, 3);
  assert.equal(again.received, 0);
  await p.keyboard.press("Tab");
  await c.tick("zalo", true);
  assert.equal(c.watches.size, 0);
});
test("Messenger monitoring shares only matched threads, stops on draft and denies unlinked proposals", async () => {
  const tab = c.page("messenger");
  await tab.setContent(`<nav role="navigation">
<a href="/messages/t/f1/"><span dir="auto">Realtor One</span></a>
<a href="/messages/e2ee/t/f2/"><span dir="auto">Agent Two</span> Apartment for rent</a>
<a href="/messages/t/f3/"><span dir="auto">Friend</span></a>
<a href="https://example.invalid/messages/t/f4/">Realtor Other</a></nav>
<main></main><div contenteditable="true" role="textbox" style="height:30px"></div>
<script>document.querySelector("nav").onclick=e=>{
e.preventDefault();const a=e.target.closest("a");history.pushState({}, "",a.href);
const n=a.firstChild.textContent;
document.querySelector("main").innerHTML='<div role="log" aria-label="Messages with '+n+'"><div role="row" aria-label="'+n+':"><span dir="auto">'+n+' message</span></div></div>';
}</script>`);
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } =
    await import("@modelcontextprotocol/sdk/inMemory.js");
  const { browserAgent } = await import("../scripts/browser/tools.ts");
  const server = browserAgent(c),
    client = new Client({ name: "monitor", version: "1" });
  const [one, two] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(one), server.connect(two)]);
  const call = (name: string, args: Record<string, string> = {}) =>
    client.callTool({ name, arguments: { channel: "messenger", ...args } });
  const read = async (name: string, args: Record<string, string> = {}) =>
    JSON.parse(
      ((await call(name, args)).content as { text: string }[])[0].text,
    );
  c.mcpEnabled = true;
  await c.watch("messenger", { ...opts, mcp: true });
  await idle("messenger");
  const { threads } = await read("rental_list");
  assert.deepEqual(
    threads.map((t: any) => t.agent),
    ["Realtor One", "Agent Two"],
  );
  const { thread, version } = threads[1];
  assert.equal(
    (await read("rental_read", { thread })).turns[0].body,
    "Agent Two message",
  );
  assert.equal((await call("rental_read")).isError, true);
  assert.equal(
    (await call("rental_draft", { thread, version, body: "Question?" }))
      .isError,
    true,
  );
  await command(
    {
      op: "link",
      channel: "messenger",
      thread,
      id,
      externalId: history("messenger", thread).at(-1)!.externalId,
    },
    tenant,
  );
  const linked = await read("rental_read", { thread });
  assert.notEqual(linked.version, version);
  assert.equal(
    (
      await read("rental_draft", {
        thread,
        version: linked.version,
        body: "Question?",
      })
    ).state,
    "draft",
  );
  await tab.getByRole("textbox").fill("Personal draft");
  assert.equal((await call("rental_list")).isError, true);
  await c.tick("messenger", true);
  assert.equal(c.watches.size, 0);
  assert.equal(await tab.getByRole("textbox").innerText(), "Personal draft");
  await client.close();
  await server.close();
});
test("revocation during scan stops imports, unsupported login and guest access fail closed", async () => {
  const tab = c.page("zalo");
  await tab.setContent(listZalo);
  await c.watch("zalo", opts);
  await tab.waitForSelector(".selected");
  const w = c.watches.get("zalo")!;
  c.stopAll();
  await tab.waitForTimeout(700);
  assert.equal(w.checked, 0);
  assert.equal(w.entries.size, 0);
  await tab.setContent('<input type="password">');
  await c.watch("zalo", opts);
  await tab.waitForTimeout(150);
  assert.equal(c.watches.size, 0);
  await assert.rejects(
    command(
      { op: "browserRoster", channel: "zalo" },
      { name: "guest", owner: false },
    ),
    /owner only/,
  );
});
test("virtual list discovers a catalog contact and explicit review links only the selected turn", async () => {
  const tab = c.page("zalo");
  await tab.setContent(listZalo);
  ingest(
    "test",
    [
      {
        title: "Virtual example",
        externalId: "virtual",
        contact: "Example Broker",
      },
    ],
    config(),
  );
  await tab.evaluate(() => {
    const list = document.querySelector<HTMLElement>("#conversationList")!;
    list.style.cssText = "height:100px;overflow:auto;";
    list.innerHTML =
      '<div style="height:210px"><div anim-data-id="other"><div class="conv-item"><span class="conv-item-title__name">Family</span></div></div></div>';
    list.onscroll = () => {
      if (list.scrollTop > 50)
        list.firstElementChild!.innerHTML =
          '<div anim-data-id="deep"><div class="conv-item"><span class="conv-item-title__name">Example Broker</span> OK</div></div>';
    };
  });
  await c.watch("zalo", opts);
  const w = await idle("zalo");
  assert.equal(w.received, 1);
  assert.deepEqual(await tab.evaluate(() => (window as any).opened), ["deep"]);
  c.stopAll();
  // A virtual list recycles its selected row. The owner reopens the intended
  // chat before switching from automatic discovery to focused review.
  await tab
    .locator('[anim-data-id="deep"] .conv-item')
    .evaluate((e: HTMLElement) => e.click());
  const v = await c.preview("zalo");
  assert.equal(history("zalo", v.thread)[0].card, null);
  await c.handoff("zalo", id, false, false);
  const rows = history("zalo", v.thread);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].card, id);
  c.stopAll();
});
test("new channel scans cannot attach a property or share content without consent", async () => {
  const item = {
    channel: "messenger",
    agent: "Synthetics",
    thread: "web:test",
    externalId: "one",
    at: new Date().toISOString(),
    direction: "in",
    body: "Demo",
  };
  for (const params of [
    { monitor: true, items: [{ ...item, card: id }] },
    { items: [item] },
  ]) {
    await assert.rejects(
      command({ op: "browserSync", ...params }, tenant),
      /policy/,
    );
  }
  assert.equal(history("messenger", item.thread).length, 0);
});

// Synthetic pages only. All network requests are intercepted above.
async function brokerPage(ch: "zalo" | "messenger", key: string) {
  const p = c.page(ch);
  const z = ch === "zalo";
  const list = z
    ? '<div id="conversationList"><div anim-data-id="' +
      key +
      '"><div class="conv-item selected"><span class="conv-item-title__name">Sample Realtor</span></div></div></div>'
    : '<nav><a href="/messages/t/' +
      key +
      '/"><span dir="auto">Sample Realtor</span></a></nav>';
  await p.setContent(
    list +
      '<div role="log" aria-label="Messages with Sample Realtor"></div><div id="richInput" role="textbox" contenteditable="true" style="height:36px"></div>',
  );
  await p.evaluate(
    ({ z, key }) => {
      const w = window as any;
      w.sent = [];
      w.messages = [];
      if (!z) {
        const link = document.querySelector("nav a") as HTMLAnchorElement;
        window.history.replaceState({}, "", link.href);
        link.onclick = (e) => e.preventDefault();
      }
      w.addMessage = (body: string, own = false) => {
        const id = String(w.messages.push(body));
        const node = document.createElement("div");
        node.id = "bb_msg_id_" + key + id;
        node.setAttribute("data-message-id", id);
        node.setAttribute("role", "row");
        node.setAttribute("aria-label", own ? "You sent:" : "Sample Realtor:");
        const span = document.createElement("span");
        span.setAttribute(
          "data-qid",
          "x@" + id + "_" + (own ? 0 : 1) + "_" + key,
        );
        span.dir = "auto";
        span.textContent = body;
        node.append(span);
        document.querySelector("[role=log]")!.append(node);
      };
      const box = document.getElementById("richInput")!;
      box.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          w.sent.push(box.innerText);
          w.addMessage(box.innerText, true);
          box.innerText = "";
        }
      };
      w.addMessage("Still looking?");
    },
    { z, key },
  );
  return {
    p,
    incoming: async (text: string) =>
      p.evaluate((text) => (window as any).addMessage(text), text),
    sent: () => p.evaluate(() => (window as any).sent as string[]),
  };
}
test("panel auto-replies only to fresh routine turns and holds an entire chat for terms or viewings", async () => {
  c.stopAll();
  c.mcpEnabled = false;
  const { incoming, sent } = await brokerPage("zalo", "auto");
  const { snapshot } = await import("../lib/api.ts");
  await control.getByText("Take back all").click();
  await control.getByText("Monitor rentals").first().click();
  await control.locator("article textarea").first().fill("Sample Realtor");
  const toggle = control.getByRole("checkbox", { name: /Send routine/ });
  assert.equal(await toggle.isChecked(), false);
  await toggle.check();
  await control.getByText("Start monitoring").click();
  await control.getByText("Stop monitoring").waitFor();
  const w = await idle("zalo");
  assert.deepEqual(await sent(), []);
  await incoming("How many bedrooms do you need?");
  await c.tick("zalo", true);
  assert.equal(w.sent, 1, c.notes.get("zalo"));
  assert.match((await sent())[0], /at least 3 bedrooms/);
  await c.tick("zalo", true);
  await incoming("How many bedrooms do you need?");
  await c.tick("zalo", true);
  assert.equal((await sent()).length, 1);
  await incoming("4 bedrooms, deposit is two months");
  await c.tick("zalo", true);
  const d = snapshot(tenant).decisions[0];
  assert.equal(d.kind, "terms");
  assert.equal(snapshot({ name: "guest", owner: false }).decisions.length, 0);
  await incoming("4 bedrooms");
  await c.tick("zalo", true);
  assert.equal((await sent()).length, 1);
  await command({ op: "resolveDecision", id: d.id }, tenant);
  assert.equal((await sent()).length, 1);
  await incoming("4 bedrooms");
  await c.tick("zalo", true);
  assert.match((await sent())[1], /photos/);
  await incoming("Can you visit tomorrow?");
  await incoming("4 bedrooms");
  await c.tick("zalo", true);
  assert.equal(snapshot(tenant).decisions[0].kind, "visit");
  assert.match(
    snapshot(tenant).decisions[0].incoming,
    /visit tomorrow.*4 bedrooms/s,
  );
  assert.equal((await sent()).length, 2);
  assert.equal(w.decisions, 2);
  c.stopAll();
});
test("Messenger sends a verified routine reply but skips phone activity, untrusted matches and read-only mode", async () => {
  const { p, incoming, sent } = await brokerPage("messenger", "autofb");
  const ch = "messenger";
  await c.watch(ch, { ...opts, autoReply: true });
  await idle(ch);
  await incoming("4 bedrooms");
  await c.tick(ch, true);
  assert.deepEqual(await sent(), []);
  const { threadKey } = await import("../scripts/browser/sites.ts");
  const thread = threadKey(ch, "autofb");
  await command(
    {
      op: "link",
      channel: ch,
      thread,
      id,
      externalId: history(ch, thread).at(-1)!.externalId,
    },
    tenant,
  );
  await incoming("Are you still looking?");
  await p.evaluate(() =>
    (window as any).addMessage("Answered from phone", true),
  );
  await c.tick(ch, true);
  assert.deepEqual(await sent(), []);
  await incoming("This home is still available");
  await c.tick(ch, true);
  assert.equal((await sent()).length, 1, c.notes.get(ch));
  assert.match((await sent())[0], /furnished bedrooms/);
  assert.equal(history(ch, thread).at(-1)?.direction, "out");
  await c.watch(ch, opts);
  await idle(ch);
  await incoming("Here are the photos");
  await c.tick(ch, true);
  assert.equal((await sent()).length, 1);
  c.stopAll();
});
test("live message change between planning and claim prevents an automatic send", async () => {
  const ch = "zalo";
  const { incoming, sent, p } = await brokerPage(ch, "race");
  const post = c.post;
  let intercepted = false;
  c.post = async (op, data) => {
    const result = await post(op, data);
    if (op === "browserPlanReply" && result) {
      intercepted = true;
      await incoming("Wait, can we agree a deposit?");
    }
    return result;
  };
  try {
    await c.watch(ch, {
      ...opts,
      autoReply: true,
      include: ["Sample Realtor"],
    });
    await idle(ch);
    await incoming("Here are the photos");
    await c.tick(ch, true);
    assert.ok(intercepted);
    assert.deepEqual(await sent(), []);
    assert.equal(await p.getByRole("textbox").innerText(), "");
    await c.tick(ch, true);
    assert.deepEqual(await sent(), []);
    assert.equal(c.watches.get(ch)?.decisions, 1);
  } finally {
    c.stopAll();
    c.post = post;
  }
});
test("contextual panel sends exact reviewed prose, then holds an indirect offer", async () => {
  const { incoming, sent } = await brokerPage("zalo", "contextual");
  const original = global.fetch;
  process.env.SCOUT_MODEL = "mock";
  const reply = "Does the study have a door that closes for calls?";
  const responses = [
    JSON.stringify({ action: "reply", body: reply }),
    "send",
    JSON.stringify({ action: "terms" }),
  ];
  const contexts: any[] = [];
  global.fetch = async (url, init) => {
    assert.equal(String(url), "https://example.invalid/chat/completions");
    const call = JSON.parse(String(init?.body));
    contexts.push(JSON.parse(call.messages[1].content).context);
    return Response.json({
      choices: [{ message: { content: responses.shift() } }],
    });
  };
  try {
    await control.getByText("Take back all").click();
    await control.getByText("Monitor rentals").first().click();
    await control.locator("article textarea").first().fill("Sample Realtor");
    await control.getByRole("checkbox", { name: /Send routine/ }).check();
    assert.equal(
      await control.locator("article select").inputValue(),
      "compose",
    );
    await control.getByText("Start monitoring").click();
    await control.getByText("Stop monitoring").waitFor();
    const w = await idle("zalo");
    assert.equal(contexts.length, 0);
    await incoming("The extra room is a study off the kitchen.");
    await c.tick("zalo", true);
    assert.deepEqual(await sent(), [reply]);
    assert.equal(contexts[1].proposal, reply);
    await incoming("Would the same arrangement as before work?");
    await c.tick("zalo", true);
    assert.equal(contexts[2].prior.at(-1).body, reply);
    assert.equal(w.decisions, 1);
    assert.deepEqual(await sent(), [reply]);
  } finally {
    c.stopAll();
    global.fetch = original;
    process.env.SCOUT_MODEL = "";
  }
});
test("an edited prior message invalidates a composed reply even if the chat head is unchanged", async () => {
  const { incoming, sent, p } = await brokerPage("messenger", "editprior");
  const original = global.fetch;
  process.env.SCOUT_MODEL = "mock";
  let calls = 0;
  global.fetch = async () => {
    calls++;
    if (calls === 2)
      await p
        .locator('[role="log"] span')
        .first()
        .evaluate((el) => (el.textContent = "Changed the earlier detail."));
    const content =
      calls === 1
        ? JSON.stringify({
            action: "reply",
            body: "Does the back room have a separate entrance?",
          })
        : "send";
    return Response.json({ choices: [{ message: { content } }] });
  };
  try {
    await c.watch("messenger", {
      ...opts,
      autoReply: true,
      composeAI: true,
      include: ["Sample Realtor"],
    });
    await idle("messenger");
    await incoming("There is another room at the back.");
    await c.tick("messenger", true);
    assert.equal(calls, 2);
    assert.deepEqual(await sent(), []);
    assert.equal(await p.getByRole("textbox").innerText(), "");
  } finally {
    c.stopAll();
    global.fetch = original;
    process.env.SCOUT_MODEL = "";
  }
});
test("connected agent uses the existing conversation and its own words without any second model", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } =
    await import("@modelcontextprotocol/sdk/inMemory.js");
  const { browserAgent } = await import("../scripts/browser/tools.ts");
  const server = browserAgent(c),
    client = new Client({ name: "agent", version: "1" });
  const [one, two] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(one), server.connect(two)]);
  const channel = "zalo";
  const { incoming, sent } = await brokerPage(channel, "agentchat");
  const call = async (name: string, args: Record<string, string> = {}) => {
    const response = await client.callTool({
      name,
      arguments: { channel, ...args },
    });
    if (response.isError) return null;
    return JSON.parse((response.content as { text: string }[])[0].text);
  };
  c.mcpEnabled = true;
  const original = global.fetch;
  let attempts = 0;
  global.fetch = async () => {
    attempts++;
    throw Error("no provider");
  };
  try {
    await control.getByText("Take back all").click();
    await control.getByText("Monitor rentals").first().click();
    await control.locator("article textarea").first().fill("Sample Realtor");
    await control.getByRole("checkbox", { name: /Send routine/ }).check();
    assert.equal(await control.locator("article select").inputValue(), "agent");
    await control.getByText("Start monitoring").click();
    await control.getByText("Stop monitoring").waitFor();
    await idle(channel);
    const thread = (await call("rental_list")).threads[0].thread;
    assert.equal((await call("rental_read", { thread })).replyToken, undefined);
    await incoming("The garden is behind the living room.");
    await c.tick(channel, true);
    const first = await call("rental_read", { thread });
    assert.equal(first.housing.criteria.minBedrooms, config().bedrooms);
    const body = "Can you get to that garden directly from the living room?";
    const args = {
      thread,
      replyToken: first.replyToken,
      action: "reply",
      body,
    };
    assert.equal((await call("rental_reply", args)).state, "sent");
    assert.equal(await call("rental_reply", args), null);
    await incoming("The door opens onto the garden.");
    await c.tick(channel, true);
    const second = await call("rental_read", { thread });
    assert.equal(second.turns.at(-2).body, body);
    await incoming("One more detail about the door.");
    assert.equal(
      await call("rental_reply", { ...args, replyToken: second.replyToken }),
      null,
    );
    await c.tick(channel, true);
    const last = await call("rental_read", { thread });
    assert.equal(
      (
        await call("rental_reply", {
          thread,
          replyToken: last.replyToken,
          action: "visit",
        })
      ).state,
      "review",
    );
    await incoming("Are you still looking?");
    await c.tick(channel, true);
    assert.equal((await call("rental_read", { thread })).replyToken, undefined);
    assert.deepEqual(await sent(), [body]);
    assert.equal(attempts, 0);
    await call("rental_release");
    assert.equal(await call("rental_reply", args), null);
  } finally {
    c.stopAll();
    global.fetch = original;
    c.mcpEnabled = false;
    await client.close();
    await server.close();
  }
});
