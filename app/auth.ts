import { timingSafeEqual } from "node:crypto";
import type { User } from "../lib/api";
export function authenticate(req: Request): User | null {
  const host = req.headers.get("host") || "";
  const origin = req.headers.get("origin");
  if (
    !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    (origin && new URL(origin).host !== host)
  )
    return null;
  const owner = process.env.SCOUT_PASSWORD;
  if (!owner) return { name: "owner", owner: true };
  const users: Record<string, string> = {
    ...JSON.parse(process.env.SCOUT_USERS || "{}"),
    owner,
  };
  const got = Buffer.from(req.headers.get("authorization") || "");
  for (const [name, pw] of Object.entries(users)) {
    if (typeof pw !== "string" || !pw) continue;
    const expected = Buffer.from(
      "Basic " + Buffer.from(name + ":" + pw).toString("base64"),
    );
    if (expected.length === got.length && timingSafeEqual(expected, got))
      return { name, owner: name === "owner" };
  }
  return null;
}
export function deny() {
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Rental Scout", charset="UTF-8"',
    },
  });
}
