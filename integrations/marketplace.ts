import { z } from "zod/v4";
import { web } from "../lib/model.ts";
// Input from an authorized export or a user-controlled listing tool.
// Never use the banner price as a monthly rate without an explicit unit.
const ad = z.object({
  url: web,
  title: z.string(),
  description: z.string().default(""),
  seller: z.string().optional(),
  monthly: z.number().positive().optional(),
  currency: z.string().optional(),
  bedrooms: z.number().optional(),
  bathrooms: z.number().optional(),
  area: z.string().optional(),
  photos: z.array(web).optional(),
});
export function marketplace(raw: unknown) {
  const item = ad.parse(raw),
    url = new URL(item.url);
  const id = url.pathname.match(/^\/marketplace\/item\/(\d+)\/?$/)?.[1];
  if (
    !id ||
    !["facebook.com", "www.facebook.com", "m.facebook.com"].includes(
      url.hostname,
    )
  )
    throw Error("invalid banner");
  const s = item.title + " " + item.description;
  const count = (pattern: RegExp) => Number(s.match(pattern)?.[1]) || undefined;
  return {
    externalId: id,
    url: url.origin + url.pathname,
    title: item.title,
    description: item.description,
    contact: item.seller,
    price: item.monthly,
    currency: item.currency,
    beds:
      item.bedrooms ??
      count(/\b(\d{1,2})\s*[- ]?\s*(?:bedrooms?|br\b|pn\b|phòng ngủ)/i),
    baths: item.bathrooms ?? count(/\b(\d{1,2})\s*(?:bathrooms?|wc\b)/i),
    photos: item.photos,
    area: item.area,
  };
}
