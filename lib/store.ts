import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  prepare,
  attachments,
  dir,
  listing,
  price,
  now,
  normalize,
  reasons,
  type Config,
  type Card,
} from "./model.ts";
let handle: DatabaseSync | undefined;
export function db() {
  if (handle) return handle;
  prepare();
  const d = new DatabaseSync(resolve(dir, "scout.sqlite"));
  d.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS prices(card TEXT, at TEXT, price INTEGER, currency TEXT);
 CREATE TABLE IF NOT EXISTS votes(card TEXT, voter TEXT, phase TEXT, choice INTEGER, PRIMARY KEY(card,voter,phase));
 CREATE TABLE IF NOT EXISTS comments(card TEXT, author TEXT, body TEXT, at TEXT);
 CREATE TABLE IF NOT EXISTS messages(channel TEXT,thread TEXT,externalId TEXT,agent TEXT,at TEXT,direction TEXT,body TEXT,card TEXT,translation TEXT, PRIMARY KEY(channel,thread,externalId));
 CREATE TABLE IF NOT EXISTS replies(
 id TEXT PRIMARY KEY,channel TEXT,thread TEXT,head TEXT,agent TEXT,kind TEXT,body TEXT,
 phase TEXT,scope TEXT,at TEXT,incoming TEXT,receipt TEXT,UNIQUE(channel,thread,head));
 CREATE TABLE IF NOT EXISTS actions(id TEXT PRIMARY KEY,kind TEXT,card TEXT,rev INTEGER,payload TEXT,state TEXT,at TEXT,receipt TEXT);
 CREATE TABLE IF NOT EXISTS events(at TEXT,kind TEXT,ref TEXT,detail TEXT);
 CREATE TABLE IF NOT EXISTS state(name TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE IF NOT EXISTS pairs(a TEXT,b TEXT,result TEXT,PRIMARY KEY(a,b));
 CREATE INDEX IF NOT EXISTS threads ON messages(channel,thread,at);
 `);
  handle = d;
  return d;
}
export function rows<T = Record<string, unknown>>(
  sql: string,
  ...args: SQLInputValue[]
) {
  return db()
    .prepare(sql)
    .all(...args) as T[];
}
export function run(sql: string, ...args: SQLInputValue[]) {
  return db()
    .prepare(sql)
    .run(...args).changes;
}
export function transaction<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    d.exec("COMMIT");
    return value;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}
export function event(kind: string, ref: string, detail = "") {
  run("INSERT INTO events VALUES(?,?,?,?)", now(), kind, ref, detail);
}
export function state(k: string) {
  return rows<{ value: string }>("SELECT value FROM state WHERE name=?", k)[0]
    ?.value;
}
export function remember(k: string, v: string) {
  run("INSERT OR REPLACE INTO state VALUES(?,?)", k, v);
}
export function cards() {
  return rows<{ data: string }>("SELECT data FROM cards").map(
    (r) => JSON.parse(r.data) as Card,
  );
}
export function card(id: string) {
  const d = rows<{ data: string }>("SELECT data FROM cards WHERE id=?", id)[0];
  if (!d) throw Error("unknown card");
  return JSON.parse(d.data) as Card;
}
export function save(l: Card) {
  run("INSERT OR REPLACE INTO cards VALUES(?,?)", l.id, JSON.stringify(l));
  run(
    "UPDATE actions SET state='stale' WHERE card=? AND rev!=? AND state IN ('draft','approved')",
    l.id,
    l.revision,
  );
}
export function change(id: string, patch: Partial<Card>, expected: number) {
  return transaction(() => {
    const old = card(id);
    if (expected !== old.revision) throw Error("stale revision");
    const updated = {
      ...old,
      ...patch,
      revision: old.revision + 1,
      updated: now(),
    };
    save(updated);
    event("edited", id, Object.keys(patch).join(", "));
    return updated;
  });
}
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export function extras(id: string) {
  return attachments.parse(JSON.parse(state("media:" + id) || "{}"));
}
export function addMedia(l: Card, raw: unknown) {
  const before = extras(l.id),
    media = attachments.parse(raw);
  const photos = [...new Set([...before.photos, ...media.photos])];
  const videos = [...new Set([...before.videos, ...media.videos])];
  if (
    photos.length === before.photos.length &&
    videos.length === before.videos.length
  )
    return;
  remember(
    "media:" + l.id,
    JSON.stringify(attachments.parse({ photos, videos })),
  );
  save({
    ...l,
    photos: [...new Set([...photos, ...l.photos])],
    videos: [...new Set([...videos, ...l.videos])],
    hashes: [],
    checks: {},
    analysis: undefined,
    revision: l.revision + 1,
    updated: now(),
  });
  event("media", l.id);
}
export function ingest(source: string, raw: unknown, c: Config) {
  const batch = listing.array().max(5000).parse(raw);
  return transaction(() => {
    let added = 0,
      changed = 0;
    for (const item of batch) {
      item.currency ??= c.currency;
      const signature = digest(JSON.stringify(item)),
        id = digest(JSON.stringify([source, item.externalId])).slice(0, 20);
      if (state("row:" + id) === signature) continue;
      const prev = rows<{ data: string }>(
        "SELECT data FROM cards WHERE id=?",
        id,
      )[0];
      const old: Card | undefined = prev && JSON.parse(prev.data);
      const at = now(),
        extra = extras(id);
      item.photos = [...new Set([...extra.photos, ...item.photos])];
      item.videos = [...new Set([...extra.videos, ...item.videos])];
      const l: Card = {
        ...item,
        id,
        source,
        updated: at,
        created: old?.created || at,
        revision: (old?.revision || 0) + 1,
        viewed: old?.viewed || false,
        archived: old?.archived || false,
        hashes: [],
        checks: {},
      };
      if (old) {
        changed++;
        if (
          JSON.stringify([old.photos, old.videos]) ===
          JSON.stringify([item.photos, item.videos])
        ) {
          l.hashes = old.hashes;
          l.analysis = old.analysis;
        }
        if (JSON.stringify(old.point) === JSON.stringify(l.point))
          l.location = old.location;
      } else added++;
      const p = price(l);
      if (!old || p !== price(old) || l.currency !== old.currency) {
        run("INSERT INTO prices VALUES(?,?,?,?)", id, at, p, l.currency!);
        if (old && p && price(old) && old.currency === l.currency) {
          const pct = (1 - p / price(old)!) * 100;
          event(
            pct >= c.priceAlertPercent ? "price-drop" : "price-change",
            id,
            price(old) + " → " + p,
          );
        }
      }
      save(l);
      remember("row:" + id, signature);
      event(old ? "refresh" : "new", id, reasons(l, c).join(", "));
    }
    return { added, changed };
  });
}
export function hashDistance(a: string, b: string) {
  let x = BigInt("0x" + a) ^ BigInt("0x" + b),
    n = 0;
  while (x) {
    x &= x - 1n;
    n++;
  }
  return n;
}
export function alike(a: Card, b: Card) {
  if (
    a.photos.some((u) => b.photos.includes(u)) ||
    a.hashes.some((x) => b.hashes.some((y) => hashDistance(x, y) <= 5))
  )
    return "photo";
  if (
    a.street &&
    b.street &&
    normalize(a.street) === normalize(b.street) &&
    a.beds === b.beds
  )
    return "street";
  if (
    a.point &&
    b.point &&
    a.precision === "exact" &&
    b.precision === "exact" &&
    Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) < 0.00025
  )
    return "pin";
  if (a.url && a.url === b.url) return "url";
  if (
    normalize(a.title).length > 10 &&
    normalize(a.title) === normalize(b.title) &&
    price(a) === price(b)
  )
    return "title";
}
export type Vote = {
  card: string;
  voter: string;
  phase: string;
  choice: number;
};
export function ranked(c: Config) {
  const all = cards(),
    votes = rows<Vote>("SELECT * FROM votes ORDER BY phase ASC");
  const accepted = new Map<string, Vote>();
  for (const v of votes) accepted.set(JSON.stringify([v.card, v.voter]), v);
  const features = (l: Card) => [
    ...new Set(
      [l.area, l.kind, ...l.tags].filter(Boolean).map((x) => normalize(x!)),
    ),
  ];
  const weights = new Map<string, number>();
  for (const v of accepted.values()) {
    const l = all.find((l) => l.id === v.card);
    if (l)
      for (const f of features(l))
        weights.set(
          f,
          (weights.get(f) || 0) + v.choice * (v.phase === "visited" ? 2 : 1),
        );
  }
  const pairs = new Map(
    rows<{ a: string; b: string; result: string }>("SELECT * FROM pairs").map(
      (x) => [x.a + x.b, x.result],
    ),
  );
  return all
    .map((l) => {
      const matches = all.flatMap((other) => {
        if (l.id === other.id) return [];
        const decision = pairs.get([l.id, other.id].sort().join(""));
        const match = decision || alike(l, other);
        return match && match !== "distinct"
          ? [{ id: other.id, match, viewed: other.viewed }]
          : [];
      });
      const traits = features(l);
      const includes = (t: string) => traits.includes(normalize(t));
      const score =
        50 +
        c.preferred.filter(includes).length * 6 -
        c.avoid.filter(includes).length * 15 +
        (c.areas.some(includes) ? 12 : 0) +
        traits.reduce(
          (n, t) => n + Math.max(-6, Math.min(6, weights.get(t) || 0)),
          0,
        ) -
        Math.round(((price(l) ?? c.budget) / c.budget) * 10);
      return { ...l, score, matches, reasons: reasons(l, c) };
    })
    .sort((a, b) => b.score - a.score || b.created.localeCompare(a.created));
}
export { randomUUID };
