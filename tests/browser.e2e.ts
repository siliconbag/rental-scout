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
  await control.getByText("Hand over for 1 hour").click();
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
test("trusted keyboard input and timeout revoke the grant", async () => {
  const p = c.page("messenger");
  await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  await p.keyboard.press("Tab");
  await c.tick("messenger");
  assert.equal(c.grants.size, 0);
  await c.preview("messenger");
  await c.handoff("messenger", id, false, false);
  c.grants.get("messenger")!.expires = Date.now() - 10;
  await c.tick("messenger");
  assert.equal(c.grants.size, 0);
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
    "rental_read",
    "rental_release",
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
