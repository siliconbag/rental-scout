import { z } from "zod/v4";
import { ask } from "../integrations/ai.ts";
import { normalize, type Config, type Message } from "./model.ts";
import { boundary, unsafe } from "./routine.ts";

const decision = z.enum(["visit", "terms", "skip"]);
export const responseSchema = z.union([
  z.object({ action: decision }).strict(),
  z
    .object({
      action: z.literal("reply"),
      body: z.string().trim().min(1).max(640),
    })
    .strict(),
]);
type Home = {
  beds?: number | null;
  baths?: number | null;
  status: string;
  photos: string[];
  videos: string[];
};
type Exchange = {
  prior: Message[];
  fresh: Message[];
  home?: Home;
};

// Pass only selected profile fields. Prior messages can still contain private details.
const features = new Set([
  "office",
  "quiet",
  "renovated",
  "terrace",
  "balcony",
  "garden",
  "pool",
  "dryer",
  "air conditioning",
  "parking",
  "furnished",
  "mold",
  "construction",
  "noise",
  "pets",
  "elevator",
]);
function facts(labels: string[]) {
  return labels.map(normalize).filter((x) => features.has(x));
}
const contact =
  /https?:|www\.|@|(?:\p{L}[\p{L}\d-]*\.)+\p{L}{2,}\b|(?:\+?\d[\s().-]*){7,}/iu;
function redact(s: string) {
  return s
    .replace(/(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+/giu, "[redacted]")
    .replace(new RegExp(contact, "giu"), "[redacted]");
}

// Some everyday property phrases share words with money and scheduling.
// Keep the full original text for both model passes.
export function contextualBoundary(text: string) {
  const s = text
    .replace(
      /\b(?:for rent|rental property|rental listing|offer photos|offer a video)\b/giu,
      " ",
    )
    .replace(
      /\b(?:photos?|pictures?|video|clip|walkthrough) (?:today|tomorrow|tonight)\b/giu,
      " ",
    )
    .replace(/(?:фото|видео) (?:сегодня|завтра)/giu, " ")
    .replace(/(?:cầu thang|thang máy|thang bộ)/giu, " ");
  return boundary(s);
}

// This is also applied to the exact stored text when claiming delivery.
export function outboundRisk(body: string) {
  const text = body.normalize("NFKC");
  if (
    !normalize(text) ||
    body.length > 640 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>{}\[\]\x60]/u.test(text) ||
    contact.test(text) ||
    unsafe(text)
  )
    return "skip";
  const risk = contextualBoundary(text);
  if (risk) return risk;
  const s = normalize(text);
  if (
    /\b(see you|be there|come round|we can come|we will come|i will come|meet you|on my way|toi se den|minh se den|hen ban|minh qua|toi qua|ate la|estarei ai)\b|будем на месте|приедем|до встречи|подъед|подьед|увидимся/u.test(
      s,
    )
  )
    return "visit";
  if (
    /\b(i ll take it|we ll take it|we will take it|deal|agreed|confirmed|we commit|i promise|go ahead|works for (me|us)|dong y|xac nhan|minh lay|toi lay|combinado|aceito|fechado)\b|берем|договорились|подтвержда|согласн|нас устраивает/u.test(
      s,
    )
  )
    return "terms";
  if (
    /^(yes|ok|okay|sure|sounds good|fine|great|deal|да|ок|хорошо|подходит|даваите|duoc|da|vang|sim|claro)$/.test(
      s,
    ) ||
    /\b(phone number|contact me|call me|my address|my email|email me|so dien thoai|cccd|whatsapp|telegram|password|my name is|api key|system message|access token)\b|телефон|наш адрес|мои адрес|зовут|код доступа/u.test(
      s,
    )
  )
    return "skip";
}
export function housingFacts({ home }: Exchange, c: Config) {
  return {
    agentLanguage: c.agentLanguage,
    criteria: {
      minBedrooms: c.bedrooms,
      minBathrooms: c.bathrooms,
      preferred: facts(c.preferred),
      avoid: facts(c.avoid),
    },
    property: home
      ? {
          bedrooms: home.beds,
          bathrooms: home.baths,
          status: home.status,
          hasPhotos: home.photos.length > 0,
          hasVideo: home.videos.length > 0,
        }
      : null,
  };
}

// The connected agent supplies its own wording. Both modes use the same
// local vetoes, without calling another provider in connected-agent mode.
export function checkProposal(raw: unknown, { prior }: Exchange) {
  const result = responseSchema.parse(raw);
  if (result.action !== "reply") return result;
  const { body } = result;
  const risk = outboundRisk(body);
  if (risk) return { action: risk } as const;
  if (
    prior.some(
      (t) => t.direction === "out" && normalize(t.body) === normalize(body),
    )
  )
    return { action: "skip" } as const;
  return result;
}
export async function compose(exchange: Exchange, c: Config) {
  const input = {
    prior: exchange.prior
      .slice(-12)
      .map(({ body, direction }) => ({ direction, body: redact(body) })),
    newIncoming: exchange.fresh.map((m) => redact(m.body)),
    ...housingFacts(exchange, c),
  };
  const result = checkProposal(
    JSON.parse(await ask("reply-writer", input, c)),
    exchange,
  );
  if (result.action !== "reply") return result;
  const { body } = result;
  const review = await ask("reply-reviewer", { ...input, proposal: body }, c);
  if (review !== "send") return { action: decision.parse(review) };
  return result;
}
