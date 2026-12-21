import { authenticate, deny } from "../../auth";
import { localMedia } from "../../../lib/media";
import { cards } from "../../../lib/store";
export async function GET(req: Request) {
  if (!authenticate(req)) return deny();
  const name = new URL(req.url).searchParams.get("file") || "";
  if (!cards().some((l) => [...l.photos, ...l.videos].includes(name)))
    return new Response(null, { status: 404 });
  try {
    const b = await localMedia(name),
      type: Record<string, string> = {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        png: "image/png",
        mp4: "video/mp4",
        mov: "video/quicktime",
        webm: "video/webm",
      };
    const headers: Record<string, string> = {
      "Content-Type": type[name.split(".").at(-1)!],
      "Cache-Control": "private, no-store",
      "Accept-Ranges": "bytes",
    };
    const range = req.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]),
        end = range[2]
          ? Math.min(Number(range[2]), b.length - 1)
          : b.length - 1;
      if (start > end) return new Response(null, { status: 416 });
      headers["Content-Range"] = "bytes " + start + "-" + end + "/" + b.length;
      return new Response(new Uint8Array(b.subarray(start, end + 1)), {
        status: 206,
        headers,
      });
    }
    return new Response(new Uint8Array(b), { headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}
