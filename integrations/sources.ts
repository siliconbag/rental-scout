import { marketplace } from "./marketplace.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import { dir, listing, web, type Source, type Config } from "../lib/model.ts";
import { bridge, bytes, json } from "./http.ts";
type Raw = Record<string, unknown>;
function url(v: unknown) {
  return web.safeParse(v).data;
}
function number(v: unknown) {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function coordinate(lat: unknown, lng: unknown) {
  const a = number(lat),
    b = number(lng);
  return a !== undefined && b !== undefined ? [a, b] : undefined;
}
export function contact(raw: Raw, text: string) {
  const candidate =
    raw.contact ||
    raw.phone ||
    raw.mobile ||
    raw.email ||
    text.match(
      /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+|0)(?:[ .()-]*\d){8,14}/i,
    )?.[0];
  return candidate ? String(candidate).slice(0, 200) : undefined;
}
export function nhatot(a: Raw) {
  const title = String(a.subject || ""),
    description = String(a.body || "").slice(0, 16000),
    text = title + " " + description;
  const resident = text.match(
    /nước ngoài[^0-9\n]{0,15}(\d{1,3}(?:[.,]\d)?)\s*(?:tr\b|triệu|tr\/)/i,
  );
  const patterns: Record<string, RegExp> = {
    pool: /hồ bơi|bể bơi|pool/i,
    terrace: /sân thượng/i,
    quiet: /yên tĩnh/i,
    office: /phòng làm việc/i,
    dryer: /máy sấy/i,
    renovated: /mới sửa|mới xây/i,
    alley: /kiệt|hẻm/i,
    garden: /sân vườn/i,
  };
  const tags = Object.entries(patterns)
    .filter(([, r]) => r.test(text))
    .map(([k]) => k);
  if (/mặt bằng|văn phòng|phòng trọ|ở ghép|theo ngày|theo giờ/i.test(title))
    tags.push("non-residential");
  if (/(không|ko) (nhận|cho).{0,16}nước ngoài/i.test(text))
    tags.push("eligibility-review");
  if (!a.list_id || !title) return null;
  return {
    externalId: String(a.list_id),
    title: title.slice(0, 200),
    description,
    kind: Number(a.category) === 1010 ? "apartment" : "house",
    url:
      url(a.url) ||
      "https://www.nhatot.com/" +
        encodeURIComponent(String(a.list_id)) +
        ".htm",
    currency: "VND",
    price: number(a.price) || null,
    residentPrice: resident
      ? Math.round(Number(resident[1].replace(",", ".")) * 1e6)
      : undefined,
    beds: number(a.rooms) || null,
    baths: number(a.toilets) || null,
    area: a.area_name || a.ward_name || String(a.ward || "") || undefined,
    street: a.street_name || undefined,
    point: coordinate(a.latitude, a.longitude),
    precision: "district",
    contact: contact(a, text),
    photos: [
      ...new Set(
        [a.image, ...(Array.isArray(a.images) ? a.images : [])]
          .map(url)
          .filter(Boolean),
      ),
    ].slice(0, 30),
    tags,
  };
}
async function vietnam(s: Source) {
  if (!s.region || !s.categories?.length)
    throw Error("region/categories missing");
  const items = new Map();
  for (const ward of [...(s.wards || []), null])
    for (const cg of s.categories) {
      for (let i = 0; i < s.pages; i++) {
        const params = new URLSearchParams({
          region_v2: String(s.region),
          cg: String(cg),
          st: "u",
          limit: "50",
          o: String(i * 50),
        });
        if (ward) params.set("ward", String(ward));
        if (items.size) await new Promise((r) => setTimeout(r, 1000));
        const data = await json(
          "https://gateway.chotot.com/v1/public/ad-listing?" + params,
        );
        if (!Array.isArray(data.ads)) throw Error("feed changed");
        for (const row of data.ads) {
          const ad = nhatot(row);
          if (ad) items.set(ad.externalId, ad);
        }
        if (data.ads.length < 50 || (i + 1) * 50 >= Number(data.total)) break;
      }
    }
  return [...items.values()];
}
export function structured(html: string, page: string) {
  const ads: unknown[] = [];
  for (const m of html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let obj;
    try {
      obj = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const a of [obj]
      .flat()
      .flatMap((o) => o?.["@graph"] || o?.itemListElement || o)
      .map((o) => o?.item || o)) {
      if (
        !a?.name ||
        ![
          "House",
          "Apartment",
          "Residence",
          "RealEstateListing",
          "SingleFamilyResidence",
          "Product",
        ].includes(a["@type"])
      )
        continue;
      const offer = [a.offers].flat()[0],
        desc = String(a.description || "");
      ads.push({
        externalId: String(a.identifier?.value || a.sku || a.url || page),
        title: a.name,
        kind: a["@type"],
        description: desc,
        url: url(a.url) || page,
        price: number(offer?.price),
        currency: offer?.priceCurrency,
        beds: number(a.numberOfBedrooms),
        baths: number(a.numberOfBathroomsTotal),
        area: a.address?.addressLocality,
        street: a.address?.streetAddress,
        point: coordinate(a.geo?.latitude, a.geo?.longitude),
        contact: contact(
          { phone: offer?.seller?.telephone, email: offer?.seller?.email },
          desc,
        ),
        photos: [a.image]
          .flat()
          .map((i) => url(i?.url ?? i))
          .filter(Boolean)
          .slice(0, 30),
      });
    }
  }
  return ads;
}
export const sources: Record<
  string,
  (s: Source, c: Config) => Promise<unknown>
> = {
  nhatot: vietnam,
  marketplace: async (s) => {
    const data = s.path
      ? JSON.parse(await readFile(join(dir, "inbox", s.path), "utf8"))
      : (await bridge("listings", { source: s.id })).items;
    return z
      .array(z.unknown())
      .parse(data)
      .map((x) => {
        try {
          return marketplace(x);
        } catch {
          return {};
        }
      });
  },
  file: async (s) =>
    JSON.parse(await readFile(join(dir, "inbox", s.path!), "utf8")),
  json: async (s) => json(s.url!),
  jsonld: async (s) => structured((await bytes(s.url!)).toString(), s.url!),
  bridge: async (s, c) =>
    (
      await bridge("listings", {
        source: s.id,
        city: c.city,
        country: c.country,
        currency: c.currency,
      })
    ).items,
};
export async function collect(s: Source, c: Config) {
  if (!Object.hasOwn(sources, s.type)) throw Error("unknown source");
  const result = z
    .array(z.record(z.string(), z.unknown()))
    .max(5000)
    .parse(await sources[s.type](s, c));
  const valid = [],
    invalid = [];
  for (const [i, r] of result.entries()) {
    const mapped = s.fields
      ? Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, r[v]]))
      : r;
    if (!mapped.contact)
      mapped.contact = contact(mapped, String(mapped.description || ""));
    const parsed = listing.safeParse(mapped);
    if (parsed.success) valid.push(parsed.data);
    else invalid.push(i);
  }
  return { valid, invalid };
}
