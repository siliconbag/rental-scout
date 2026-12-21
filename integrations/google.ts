import { z } from "zod/v4";
import { json, post } from "./http.ts";
import { cards, card, change } from "../lib/store.ts";
import { price, type Config, type Point } from "../lib/model.ts";
const base = "https://www.googleapis.com/calendar/v3/";
async function auth() {
  const e = process.env;
  if (e.GOOGLE_REFRESH_TOKEN) {
    const response = await json("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        refresh_token: e.GOOGLE_REFRESH_TOKEN,
        client_id: e.GOOGLE_CLIENT_ID || "",
        client_secret: e.GOOGLE_CLIENT_SECRET || "",
        grant_type: "refresh_token",
      }),
    });
    return {
      authorization: "Bearer " + z.string().min(1).parse(response.access_token),
    };
  }
  if (!e.GOOGLE_ACCESS_TOKEN) throw Error("Google OAuth disabled");
  return { authorization: "Bearer " + e.GOOGLE_ACCESS_TOKEN };
}
function maps(fields: string) {
  const k = process.env.GOOGLE_MAPS_KEY;
  if (!k) throw Error("Maps disabled");
  return { "X-Goog-Api-Key": k, "X-Goog-FieldMask": fields };
}
const latLng = ([latitude, longitude]: Point) => ({ latitude, longitude });
export async function surroundings(id: string, c: Config) {
  const l = card(id);
  if (!l.point) throw Error("missing pin");
  const res = await json(
    "https://places.googleapis.com/v1/places:searchNearby",
    post(
      {
        includedTypes: c.places,
        maxResultCount: 12,
        languageCode: c.language,
        locationRestriction: {
          circle: { center: latLng(l.point), radius: 1000 },
        },
      },
      maps("places.displayName,places.primaryType,places.googleMapsUri"),
    ),
  );
  const items = z
    .array(
      z.object({
        displayName: z.object({ text: z.string() }),
        primaryType: z.string().optional(),
        googleMapsUri: z.string().optional(),
      }),
    )
    .parse(res.places || []);
  const location = items
    .map((p) =>
      [p.displayName.text, p.primaryType, p.googleMapsUri]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
  change(id, { location }, l.revision);
  return items;
}
export async function drive(a: Point, b: Point, c: Config) {
  const data = await json(
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    post(
      {
        origin: { location: { latLng: latLng(a) } },
        destination: { location: { latLng: latLng(b) } },
        travelMode: c.travelMode,
      },
      maps("routes.distanceMeters,routes.duration"),
    ),
  );
  const route = z
    .object({
      duration: z.string().regex(/^\d+(\.\d+)?s$/),
      distanceMeters: z.number(),
    })
    .parse(data.routes[0]);
  return {
    minutes: Math.ceil(parseFloat(route.duration) / 60),
    meters: route.distanceMeters,
  };
}
export type Busy = { start: string; end: string };
export async function busy(
  start: string,
  end: string,
  c: Config,
): Promise<Busy[]> {
  const r = await json(
    base + "freeBusy",
    post(
      {
        timeMin: start,
        timeMax: end,
        timeZone: c.timezone,
        items: c.calendars.map((id) => ({ id })),
      },
      await auth(),
    ),
  );
  return c.calendars.flatMap((id) => {
    const result = r.calendars?.[id];
    if (!result || result.errors?.length) throw Error("calendar unavailable");
    return z
      .array(
        z.object({
          start: z.iso.datetime({ offset: true }),
          end: z.iso.datetime({ offset: true }),
        }),
      )
      .parse(result.busy);
  });
}
export async function schedule(
  id: string,
  actionId: string,
  start: string,
  end: string,
  c: Config,
) {
  if (process.env.SCOUT_CALENDAR_WRITE !== "true")
    throw Error("calendar writes disabled");
  const l = card(id);
  const result = await json(
    base +
      "calendars/" +
      encodeURIComponent(c.calendars[0]) +
      "/events?sendUpdates=none",
    post(
      {
        id: "a" + actionId.replaceAll("-", ""),
        summary: "Viewing · " + l.title,
        location: l.street || l.point?.join(","),
        description: [l.url, l.contact].filter(Boolean).join("\n"),
        visibility: "private",
        start: { dateTime: start, timeZone: c.timezone },
        end: { dateTime: end, timeZone: c.timezone },
      },
      await auth(),
    ),
  );
  return z.string().min(1).parse(result.id);
}
export async function exportSheet() {
  const id = process.env.GOOGLE_SHEET_ID;
  if (process.env.SCOUT_SHEETS_WRITE !== "true" || !id)
    throw Error("Sheets disabled");
  const values = [
    [
      "id",
      "title",
      "area",
      "currency",
      "monthly",
      "beds",
      "baths",
      "status",
      "url",
      "last update",
    ],
    ...cards().map((l) => [
      l.id,
      l.title,
      l.area || "",
      l.currency,
      price(l) ?? "",
      l.beds ?? "",
      l.baths ?? "",
      l.archived ? "archived" : l.status,
      l.url || "",
      l.updated,
    ]),
  ];
  const r = await json(
    "https://sheets.googleapis.com/v4/spreadsheets/" +
      encodeURIComponent(id) +
      "/values/RentalScout!A1:J" +
      values.length +
      "?valueInputOption=RAW",
    { ...post({ values }, await auth()), method: "PUT" },
  );
  return z.number().parse(r.updatedRows);
}
