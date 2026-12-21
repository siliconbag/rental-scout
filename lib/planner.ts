import type { Config, Point } from "./model.ts";
import { drive, busy, type Busy } from "../integrations/google.ts";
import { card, rows } from "./store.ts";
const iso = (n: number) => new Date(n).toISOString();
export function overlaps(start: number, end: number, blocked: Busy[]) {
  return blocked.some(
    (x) => start < Date.parse(x.end) && end > Date.parse(x.start),
  );
}
export function localBusy() {
  return rows<{ id: string; payload: string }>(
    "SELECT id,payload FROM actions WHERE kind='visit' AND state IN ('approved','sending','uncertain','sent','booking','booked')",
  ).map((a) => ({ id: a.id, ...JSON.parse(a.payload).slot }));
}
function km(a: Point, b: Point) {
  const rad = Math.PI / 180;
  return (
    12742 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
            Math.cos(a[0] * rad) *
              Math.cos(b[0] * rad) *
              Math.sin(((b[1] - a[1]) * rad) / 2) ** 2,
        ),
      ),
    )
  );
}
export async function plan(
  ids: string[],
  start: string,
  c: Config,
  google: boolean,
  calendar: boolean,
) {
  const left = [...new Set(ids)].map(card);
  if (left.some((l) => !l.point || l.precision !== "exact"))
    throw Error("exact pins required");
  let position = c.origin || left[0].point!,
    time = Date.parse(start);
  const route = [];
  const end = time + 48 * 3600000;
  const blocked = [
    ...localBusy(),
    ...(calendar ? await busy(start, iso(end), c) : []),
  ];
  while (left.length) {
    left.sort((a, b) => km(position, a.point!) - km(position, b.point!));
    const l = left.shift()!,
      distance = km(position, l.point!);
    const leg =
      google && distance > 0
        ? await drive(position, l.point!, c)
        : {
            minutes: Math.ceil(
              (distance / (c.travelMode === "WALK" ? 4 : 18)) * 60,
            ),
            meters: Math.round(distance * 1000),
          };
    const before = time;
    time += (leg.minutes + c.bufferMinutes) * 60000;
    const until = time + c.visitMinutes * 60000;
    if (until > end) throw Error("plan exceeds horizon");
    route.push({
      id: l.id,
      ...leg,
      estimate: !google,
      start: iso(time),
      end: iso(until),
      conflict: overlaps(before, until + c.bufferMinutes * 60000, blocked),
    });
    time = until;
    position = l.point!;
  }
  return { route, calendarChecked: calendar };
}
export function windowFor(slot: Busy, c: Config) {
  return {
    start: iso(Date.parse(slot.start) - 60000 * c.bufferMinutes),
    end: iso(Date.parse(slot.end) + 60000 * c.bufferMinutes),
  };
}
