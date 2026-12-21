import { z } from "zod/v4";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
if (existsSync(".env") && !process.env.NEXT_RUNTIME) loadEnvFile(".env");
export const dir = resolve(process.env.SCOUT_DATA || ".local");
export function prepare() {
  for (const folder of ["", "media", "inbox"])
    mkdirSync(resolve(dir, folder), { recursive: true, mode: 0o700 });
}
export const key = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const file = z.string().regex(/^[a-zA-Z0-9_-]{1,110}\.[a-z0-9]{2,5}$/);
const text = z.string().trim().min(1).max(200);
const list = z.array(text).max(80);
const count = z.number().int().min(0).max(999);
export const web = z
  .string()
  .url()
  .max(2048)
  .refine((s) => {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password;
  });
export const point = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
]);
export type Point = z.infer<typeof point>;
const money = z.number().int().positive().max(1e13);
const source = z
  .object({
    type: key,
    id: key,
    enabled: z.boolean(),
    url: web.optional(),
    path: file.optional(),
    region: count.or(z.number().int().positive()).optional(),
    categories: z.array(z.number().int()).optional(),
    wards: z.array(z.number().int()).optional(),
    pages: z.number().int().min(1).max(20).default(1),
    fields: z.record(key, text).optional(),
  })
  .strict();
export type Source = z.infer<typeof source>;
export const settings = z
  .object({
    city: text,
    country: text,
    language: text,
    agentLanguage: text,
    currency: z.string().regex(/^[A-Z]{3}$/),
    timezone: text.refine((t) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: t });
        return true;
      } catch {
        return false;
      }
    }),
    budget: money,
    bedrooms: count,
    bathrooms: count,
    household: z.object({ adults: count, children: count }),
    preferred: list,
    avoid: list,
    areas: list,
    excludedAreas: list,
    requirements: z.array(key).min(1),
    sources: z
      .array(source)
      .refine((a) => new Set(a.map((s) => s.id)).size === a.length),
    channels: z.array(key),
    mode: z.enum(["paused", "search", "closed"]),
    intervalMinutes: z.number().int().min(5).max(43200),
    travelMode: z.enum(["DRIVE", "TWO_WHEELER", "WALK", "BICYCLE"]),
    visitMinutes: count.min(1),
    bufferMinutes: count,
    calendars: list.min(1),
    places: z.array(key).max(10),
    mapTiles: z.boolean(),
    autoDraft: z.boolean(),
    autoVision: z.boolean(),
    blockedAgents: list,
    origin: point.optional(),
    mediaHosts: list.default([]),
    newDays: count.min(1).default(5),
    priceAlertPercent: z.number().min(0).max(100).default(5),
  })
  .strict();
export type Config = z.infer<typeof settings>;
export function config(): Config {
  return settings.parse(
    JSON.parse(
      readFileSync(process.env.SCOUT_CONFIG || "config/default.json", "utf8"),
    ),
  );
}
export const listing = z
  .object({
    externalId: text,
    title: text,
    description: z.string().max(16000).default(""),
    url: web.optional(),
    kind: text.default("house"),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    price: money.nullish(),
    residentPrice: money.nullish(),
    beds: count.nullish(),
    baths: count.nullish(),
    area: text.optional(),
    street: text.optional(),
    point: point.optional(),
    precision: z
      .enum(["exact", "street", "district", "meeting"])
      .default("district"),
    tags: list.default([]),
    status: z.enum(["available", "rented", "unknown"]).default("unknown"),
    contact: text.optional(),
    photos: z
      .array(z.union([file, web]))
      .max(30)
      .default([]),
    videos: z
      .array(z.union([file, web]))
      .max(8)
      .default([]),
    deposit: count.optional(),
    advance: count.optional(),
    months: count.optional(),
  })
  .strict();
export type Listing = z.infer<typeof listing>;
export type Card = Listing & {
  id: string;
  source: string;
  revision: number;
  created: string;
  updated: string;
  viewed: boolean;
  archived: boolean;
  checks: Record<string, string>;
  hashes: string[];
  analysis?: string;
  location?: string;
};
export const attachments = z
  .object({
    photos: listing.shape.photos,
    videos: listing.shape.videos,
  })
  .strict();
export const message = z
  .object({
    channel: key,
    thread: text,
    agent: text,
    externalId: text,
    at: z.iso.datetime({ offset: true }),
    direction: z.enum(["in", "out"]),
    body: z.string().min(1).max(8000),
    media: attachments.optional(),
    card: key.optional(),
  })
  .strict();
export type Message = z.infer<typeof message>;
export const now = () => new Date().toISOString();
export const normalize = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d")
    .replace(/[^\p{L}\p{N}]/gu, " ")
    .trim()
    .replace(/ +/g, " ");
export function price(l: Listing) {
  return l.residentPrice ?? l.price ?? null;
}
export function reasons(l: Listing, c: Config) {
  const r: string[] = [];
  if (l.status === "rented") r.push("rented");
  if (l.beds != null && l.beds < c.bedrooms) r.push("bedrooms");
  if (l.baths != null && l.baths < c.bathrooms) r.push("bathrooms");
  if (l.currency && l.currency !== c.currency) r.push("currency");
  else if ((price(l) || 0) > c.budget) r.push("budget");
  if (
    c.excludedAreas.some((a) =>
      normalize([l.area, l.street].join(" ")).includes(normalize(a)),
    )
  )
    r.push("location");
  if (l.tags.includes("non-residential")) r.push("non-residential");
  return r;
}
export function missing(l: Card, c: Config) {
  const r = c.requirements.filter(
    (k) =>
      !Object.hasOwn(l.checks, k) ||
      /^(unknown|pending|unverified|нет данных|уточняется|неизвестно|[?-])$/i.test(
        l.checks[k],
      ),
  );
  if (l.precision !== "exact" || !l.point) r.push("pin");
  if (!price(l) || !l.beds || !l.baths || l.status !== "available")
    r.push("availability/price/rooms");
  return r;
}
