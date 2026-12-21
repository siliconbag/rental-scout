import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
const path = mkdtempSync(join(tmpdir(), "scout-test-"));
process.env.SCOUT_DATA = path;
process.env.SCOUT_CONFIG = "config/default.json";
for (const k of [
  "GOOGLE_REFRESH_TOKEN",
  "SCOUT_AI_KEY",
  "GOOGLE_ACCESS_TOKEN",
  "GOOGLE_MAPS_KEY",
  "SCOUT_SEND",
  "SCOUT_MODEL",
  "SCOUT_BRIDGE_URL",
  "SCOUT_CALENDAR_WRITE",
  "SCOUT_SHEETS_WRITE",
  "SCOUT_PASSWORD",
])
  process.env[k] = "";
const { config, settings, reasons, listing, missing } =
  await import("../lib/model.ts");
const { db, cards, card, ingest, change, ranked, rows } =
  await import("../lib/store.ts");
const { command, snapshot } = await import("../lib/api.ts");
const {
  receive,
  approve,
  actions,
  propose,
  dispatch,
  cancel,
  confirm,
  history,
} = await import("../lib/workflow.ts");
const { cycle } = await import("../lib/jobs.ts");
const { frames, hash, inspect, localMedia } = await import("../lib/media.ts");
const { nhatot, structured, collect } =
  await import("../integrations/sources.ts");
const { plan } = await import("../lib/planner.ts");
const { authenticate } = await import("../app/auth.ts");
const c = { ...config(), channels: ["zalo", "messenger"] };
const user = { name: "member", owner: false };
const house = {
  title: "Example",
  externalId: "one",
  price: 2000,
  beds: 3,
  baths: 2,
  contact: "Demo broker",
  tags: ["quiet"],
  status: "available",
  point: [0, 0],
  precision: "exact",
};
const add = (externalId: string, name = externalId) => {
  ingest("test", [{ ...house, externalId, title: name, point: undefined }], c);
  return cards().find((x) => x.externalId === externalId)!;
};
const draft = (id: string, thread = id) => ({
  channel: "zalo",
  thread,
  agent: "Demo broker",
  card: id,
  revision: card(id).revision,
  kind: "question",
  body: "Is it available?",
});
const original = global.fetch;
after(() => {
  global.fetch = original;
  db().close();
  rmSync(path, { recursive: true, force: true });
});
test("zero data, config validation, idempotent import, price history", () => {
  assert.equal(cards().length, 0);
  for (const name of ["default", "danang", "lisbon"])
    settings.parse(
      JSON.parse(readFileSync("config/" + name + ".json", "utf8")),
    );
  assert.throws(() => settings.parse({ ...c, timezone: "No/Zone" }));
  assert.equal(ingest("test", [house], c).added, 1);
  assert.equal(ingest("test", [house], c).changed, 0);
  const l = cards()[0];
  change(l.id, { viewed: true }, 1);
  ingest("test", [{ ...house, price: 1800 }], c);
  assert.equal(card(l.id).viewed, true);
  assert.equal(rows("SELECT * FROM prices").length, 2);
  assert.equal(rows("SELECT * FROM events WHERE kind='price-drop'").length, 1);
  assert.throws(() => ingest("test", [house, { title: "bad" }], c));
  assert.equal(card(l.id).price, 1800);
});
test("missing is not zero, mismatched currency and premium", () => {
  assert.deepEqual(
    reasons(listing.parse({ title: "A", externalId: "1" }), c),
    [],
  );
  assert.deepEqual(
    reasons(
      listing.parse({ ...house, beds: 2, baths: 1, residentPrice: 2600 }),
      c,
    ),
    ["bedrooms", "bathrooms", "budget"],
  );
  assert.ok(
    reasons(listing.parse({ ...house, currency: "EUR" }), c).includes(
      "currency",
    ),
  );
  assert.throws(() => listing.parse({ ...house, url: "javascript:void(0)" }));
});
test("Vietnam and JSON-LD parsers preserve uncertainty", () => {
  const vn = listing.parse(
    nhatot({
      list_id: 1,
      subject: "Nhà 4 phòng",
      body: "khách nước ngoài 23 triệu, sân thượng",
      rooms: 4,
      price: 21000000,
    }),
  );
  assert.equal(vn.residentPrice, 23000000);
  assert.deepEqual(vn.tags, ["terrace"]);
  const [item] = structured(
    '<script type="application/ld+json">{"@type":"House","name":"Home","offers":{"price":"1550","priceCurrency":"EUR"}}</script>',
    "https://example.invalid/unit",
  );
  assert.equal(listing.parse(item).price, 1550);
});
test("file feed maps columns and skips malformed rows", async () => {
  writeFileSync(
    join(path, "inbox", "list.json"),
    JSON.stringify([{ id: "a", label: "House" }, {}]),
  );
  const result = await collect(
    {
      id: "file",
      type: "file",
      path: "list.json",
      enabled: true,
      pages: 1,
      fields: { externalId: "id", title: "label" },
    },
    c,
  );
  assert.equal(result.valid.length, 1);
  assert.deepEqual(result.invalid, [1]);
});
test("guest cannot approve, visited votes override the same member's photo vote", async () => {
  const l = add("pref");
  const score = () => ranked(c).find((x) => x.id === l.id)!.score;
  const base = score(),
    vote = { op: "vote", id: l.id, phase: "photo", choice: 1 };
  await command(vote, user);
  assert.ok(score() > base);
  await assert.rejects(command({ ...vote, phase: "visited" }, user));
  await assert.rejects(command({ op: "approve", id: l.id }, user));
  change(l.id, { viewed: true }, 1);
  await command({ ...vote, phase: "visited", choice: -1 }, user);
  assert.ok(score() < base);
  assert.equal(snapshot(user).cards[0].contact, undefined);
  assert.throws(() => propose(draft(l.id), c));
});
test("revision and thread gates cancel stale requests", () => {
  const l = add("gate"),
    id = propose(draft(l.id), c);
  approve(id, c);
  change(l.id, { archived: false }, 1);
  assert.equal(actions().find((a) => a.id === id)?.state, "stale");
  assert.throws(() => approve(id, c));
  const id2 = propose(draft(l.id), c);
  const msg = {
    ...draft(l.id),
    externalId: "new-incoming",
    direction: "in",
    at: new Date().toISOString(),
    body: "Still looking?",
  };
  const { revision, kind, ...m } = msg;
  assert.equal(receive([m, m]).length, 1);
  assert.throws(() => approve(id2, c));
  assert.throws(() =>
    propose(draft(l.id), { ...c, blockedAgents: ["Demo broker"] }),
  );
  const closed = { ...c, mode: "closed" as const };
  assert.throws(() => propose(draft(l.id), closed));
  const thanks = propose({ ...draft(l.id), kind: "thanks" }, closed);
  assert.ok(thanks);
  cancel(thanks);
});
test("similar photos, distinct IDs, no automatic merge", async () => {
  const a = add("photo1"),
    b = add("photo2");
  const image = await sharp({
    create: { width: 240, height: 160, channels: 3, background: "green" },
  })
    .jpeg()
    .toBuffer();
  writeFileSync(join(path, "media", "unit.jpg"), image);
  writeFileSync(join(path, "media", "other.jpg"), image);
  for (const [l, n] of [
    [a, "unit.jpg"],
    [b, "other.jpg"],
  ] as const) {
    change(l.id, { photos: [n] }, l.revision);
    await inspect(l.id, c, false);
  }
  assert.equal(ranked(c).find((r) => r.id === a.id)?.matches[0].match, "photo");
  assert.throws(() => propose(draft(a.id), c));
  assert.equal((await hash(image)).length, 16);
  await assert.rejects(localMedia("../unit.jpg"));
});
test("FFmpeg decodes generated video with no external file", async () => {
  const input = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:size=160x120:rate=5:duration=6",
    "-c:v",
    "mpeg4",
    "-f",
    "mp4",
    "-movflags",
    "frag_keyframe+empty_moov",
    "pipe:1",
  ]);
  assert.ok((await frames(input)).length >= 1);
});
test("slot requires evidence and buffers, estimates create no calendar event", async () => {
  const l = add("trip"),
    start = new Date(Date.now() + 86400000).toISOString();
  assert.throws(() => propose({ ...draft(l.id), kind: "visit", start }, c));
  assert.ok(missing(l, c).length);
  change(
    l.id,
    {
      checks: Object.fromEntries(
        c.requirements.map((k) => [k, "verified sample"]),
      ),
      point: [1, 1],
    },
    l.revision,
  );
  const id = propose({ ...draft(l.id), kind: "visit", start }, c);
  approve(id, c);
  const other = add("trip2");
  change(other.id, { checks: card(l.id).checks, point: [1.01, 1.01] }, 1);
  assert.throws(() => propose({ ...draft(other.id), kind: "visit", start }, c));
  const itinerary = await plan([l.id, other.id], start, c, false, false);
  assert.equal(itinerary.route[0].conflict, true);
  assert.ok(itinerary.route[1].minutes > 0);
  cancel(id);
});
test("no send by default, preflight and ambiguous delivery halt replay", async () => {
  const l = add("uncertain"),
    id = propose(draft(l.id), c);
  approve(id, c);
  await assert.rejects(dispatch(id, c));
  process.env.SCOUT_SEND = "true";
  process.env.SCOUT_BRIDGE_URL = "https://example.invalid";
  process.env.SCOUT_BRIDGE_TOKEN = "fixture";
  let active = true,
    calls = 0;
  global.fetch = async (u) => {
    if (String(u).endsWith("preflight"))
      return Response.json({
        head: "",
        agent: "Demo broker",
        draft: false,
        active,
        alreadyAnswered: false,
      });
    calls++;
    return Response.json({});
  };
  await assert.rejects(dispatch(id, c));
  assert.equal(calls, 0);
  active = false;
  await assert.rejects(dispatch(id, c));
  await assert.rejects(dispatch(id, c));
  assert.equal(calls, 1);
  assert.equal(actions().find((a) => a.id === id)?.state, "uncertain");
});
test("mock calendar checks all availability, sends once, books privately after confirmation", async () => {
  const l = add("booking");
  change(
    l.id,
    {
      checks: Object.fromEntries(
        c.requirements.map((k) => [k, "verified sample"]),
      ),
      point: [2, 2],
    },
    1,
  );
  const id = propose(
    {
      ...draft(l.id),
      kind: "visit",
      start: new Date(Date.now() + 172800000).toISOString(),
    },
    c,
  );
  approve(id, c);
  process.env.GOOGLE_ACCESS_TOKEN = "fixture";
  process.env.SCOUT_CALENDAR_WRITE = "true";
  let blocked = true,
    count = 0;
  global.fetch = async (u, init) => {
    const s = String(u);
    if (s.endsWith("freeBusy"))
      return Response.json({
        calendars: {
          primary: {
            busy: blocked
              ? [
                  {
                    start: new Date().toISOString(),
                    end: new Date().toISOString(),
                  },
                ]
              : [],
          },
        },
      });
    if (s.includes("/events?")) {
      const e = JSON.parse(String(init?.body));
      assert.equal(e.visibility, "private");
      assert.equal(e.attendees, undefined);
      count++;
      return Response.json({ id: "event" });
    }
    if (s.endsWith("preflight"))
      return Response.json({
        head: "",
        agent: "Demo broker",
        draft: false,
        active: false,
        alreadyAnswered: false,
      });
    return Response.json({ receipt: "sent-once" });
  };
  await assert.rejects(dispatch(id, c));
  blocked = false;
  assert.equal(await dispatch(id, c), "sent-once");
  assert.equal(count, 0);
  await assert.rejects(dispatch(id, c));
  await assert.rejects(confirm(id, c), /missing reply/);
  receive([
    {
      agent: "Demo broker",
      channel: "zalo",
      thread: l.id,
      card: l.id,
      externalId: "reply",
      at: new Date(Date.now() + 2000).toISOString(),
      direction: "in",
      body: "Confirmed",
    },
  ]);
  await confirm(id, c);
  await assert.rejects(confirm(id, c));
  assert.equal(count, 1);
});
test("worker stores reply, translation, draft and cursor only once", async () => {
  const l = add("incoming");
  process.env.SCOUT_MODEL = "fixture";
  process.env.SCOUT_AI_URL = "https://example.invalid";
  let counter = 0;
  global.fetch = async (u, init) => {
    const args = JSON.parse(String(init?.body));
    if (String(u).endsWith("/inbox"))
      return Response.json({
        cursor: "last",
        messages: [
          {
            card: l.id,
            thread: "test",
            channel: args.channel,
            externalId: "m",
            agent: "Demo broker",
            at: new Date().toISOString(),
            direction: "in",
            body: "Can I help?",
          },
        ],
      });
    counter++;
    return Response.json({
      choices: [{ message: { content: "Sample text" } }],
    });
  };
  const active = { ...c, autoDraft: true, channels: ["zalo"] };
  await cycle(active);
  await cycle(active);
  assert.equal(history("zalo", "test")[0].translation, "Sample text");
  assert.equal(counter, 2);
  assert.equal(actions().find((x) => x.card === l.id)?.state, "draft");
  assert.deepEqual(await cycle({ ...active, mode: "paused" }), []);
});
test("authentication rejects unexpected host and origin", () => {
  const req = (host: string, origin: string) =>
    new Request("http://localhost", { headers: { host, origin } });
  assert.ok(authenticate(req("localhost", "http://localhost"))?.owner);
  assert.equal(authenticate(req("localhost", "https://example.invalid")), null);
  assert.equal(
    authenticate(req("example.invalid", "https://example.invalid")),
    null,
  );
  process.env.SCOUT_PASSWORD = "fixture";
  assert.equal(authenticate(req("localhost", "http://localhost")), null);
});
test("Marketplace strips tracking, preserves unknown rate and requires an item URL", async () => {
  const { marketplace } = await import("../integrations/marketplace.ts");
  const [ad] = JSON.parse(readFileSync("examples/marketplace.json", "utf8"));
  const item = marketplace({
    ...ad,
    monthly: undefined,
    url: ad.url + "?source=x",
  });
  assert.equal(item.price, undefined);
  assert.equal(item.beds, 4);
  assert.equal(item.url, ad.url);
  assert.throws(() => marketplace({ ...ad, url: "https://example.invalid/" }));
});
test("file adapters, one-to-one sender check, cursor, attribution", async () => {
  const { inbox, parseExport } = await import("../integrations/channels.ts");
  process.env.SCOUT_BRIDGE_URL = "";
  const sample = JSON.parse(readFileSync("examples/messenger.json", "utf8"));
  assert.equal(parseExport("messenger", sample)[0].direction, "in");
  sample.messages[0].sender_name = "Unexpected";
  assert.throws(() => parseExport("messenger", sample));
  writeFileSync(
    join(path, "inbox", "zalo.json"),
    readFileSync("examples/zalo.json"),
  );
  const page = (await inbox("zalo", undefined, c))!;
  assert.equal(receive(page.messages).length, 1);
  assert.equal(receive(page.messages).length, 0);
  assert.equal(await inbox("zalo", page.cursor, c), null);
  const l = add("assign");
  const op = {
    op: "link",
    id: l.id,
    channel: "zalo",
    thread: "example",
    externalId: "example-in",
  };
  await assert.rejects(command(op, user));
  await command(op, { ...user, owner: true });
  assert.equal(history("zalo", "example")[0].card, l.id);
  await assert.rejects(command(op, { ...user, owner: true }));
});
test("inbound photos are card-scoped, survive refresh and invalidate stale approval", () => {
  const l = add("evidence");
  const id = propose(draft(l.id), c);
  approve(id, c);
  const m = {
    channel: "zalo",
    thread: l.id,
    externalId: "file",
    at: new Date().toISOString(),
    agent: "Demo broker",
    body: "[attachment]",
    direction: "in",
    media: { photos: ["new-image.jpg"], videos: ["example.mp4"] },
  };
  assert.throws(() => receive([m]));
  receive([{ ...m, card: l.id }]);
  assert.equal(actions().find((a) => a.id === id)?.state, "stale");
  ingest("test", [{ ...house, externalId: "evidence", price: 1600 }], c);
  assert.deepEqual(card(l.id).photos, ["new-image.jpg"]);
  assert.deepEqual(card(l.id).videos, ["example.mp4"]);
});
test("Maps and Sheets request contracts use an explicit radius, mode and RAW values", async () => {
  const { drive, surroundings, exportSheet } =
    await import("../integrations/google.ts");
  process.env.GOOGLE_MAPS_KEY = "fixture";
  process.env.GOOGLE_SHEET_ID = "sample";
  process.env.SCOUT_SHEETS_WRITE = "true";
  process.env.GOOGLE_ACCESS_TOKEN = "fixture";
  global.fetch = async (u, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(u).includes("places:searchNearby")) {
      assert.equal(body.locationRestriction.circle.radius, 1000);
      return Response.json({
        places: [{ displayName: { text: "Demo park" } }],
      });
    }
    if (String(u).includes("computeRoutes")) {
      assert.equal(body.travelMode, c.travelMode);
      return Response.json({
        routes: [{ duration: "121s", distanceMeters: 600 }],
      });
    }
    assert.ok(String(u).endsWith("?valueInputOption=RAW"));
    assert.equal(init?.method, "PUT");
    assert.equal(body.values[0].includes("contact"), false);
    return Response.json({ updatedRows: body.values.length });
  };
  const id = cards().find((x) => x.point)!.id;
  await surroundings(id, c);
  assert.equal(card(id).location, "Demo park");
  assert.equal((await drive([0, 0], [1, 1], c)).minutes, 3);
  assert.equal(await exportSheet(), cards().length + 1);
});
