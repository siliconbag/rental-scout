import { authenticate, deny } from "../../auth";
import { snapshot, command } from "../../../lib/api";
import { db } from "../../../lib/store";
import { config } from "../../../lib/model";
export const dynamic = "force-dynamic";
export function GET(req: Request) {
  if (new URL(req.url).searchParams.has("health")) {
    config();
    db().prepare("SELECT 1").get();
    return Response.json({ ok: true });
  }
  const user = authenticate(req);
  if (!user) return deny();
  return Response.json(snapshot(user), {
    headers: { "Cache-Control": "no-store" },
  });
}
export async function POST(req: Request) {
  const user = authenticate(req);
  if (!user) return deny();
  if (
    req.headers.get("x-scout") !== "1" ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return new Response(null, { status: 403 });
  try {
    const body = await req.text();
    if (body.length > 4000000) throw Error("body too large");
    const result = await command(JSON.parse(body), user);
    return Response.json({ ok: true, result });
  } catch (e) {
    const safe = [
      "already viewed",
      "manual review",
      "thread changed",
      "viewing conflict",
      "unsafe thread",
      "facts changed",
      "stale revision",
      "policy",
      "calendar busy",
      "expired or unapproved",
      "verify before viewing",
      "review filters and duplicates",
      "owner only",
      "missing confirmation or permission",
      "AI disabled",
      "no accessible frames",
      "sending disabled",
      "pending action",
      "exact pins required",
      "Maps disabled",
      "Google OAuth disabled",
      "Sheets disabled",
      "not a new question",
      "running",
    ];
    return Response.json(
      {
        error:
          e instanceof Error && safe.includes(e.message)
            ? e.message
            : "Check input, permissions, queue and provider settings",
      },
      { status: 400 },
    );
  }
}
