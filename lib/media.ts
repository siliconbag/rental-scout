import sharp from "sharp";
import {
  readFile,
  mkdtemp,
  rm,
  writeFile,
  readdir,
  realpath,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dir, file, web, type Config } from "./model.ts";
import { card, change } from "./store.ts";
import { bytes } from "../integrations/http.ts";
import { ask } from "../integrations/ai.ts";
export async function localMedia(name: string) {
  const base = await realpath(join(dir, "media")),
    path = await realpath(join(base, file.parse(name)));
  if (
    dirname(path) !== base ||
    !/\.(jpg|jpeg|webp|png|mp4|webm|mov)$/i.test(path) ||
    (await stat(path)).size > 64000000
  )
    throw Error("invalid asset");
  return readFile(path);
}
async function load(name: string, c: Config, limit: number) {
  if (file.safeParse(name).success) return localMedia(name);
  if (!c.mediaHosts.includes(new URL(web.parse(name)).hostname))
    throw Error("media host disabled");
  return bytes(name, {}, limit);
}
export async function hash(img: Buffer) {
  const pixels = await sharp(img, { limitInputPixels: 36000000 })
    .rotate()
    .removeAlpha()
    .greyscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer();
  let bits = 0n;
  for (let i = 0; i < 72; i++)
    if (i % 9 !== 8) bits = bits * 2n + BigInt(pixels[i] > pixels[i + 1]);
  return bits.toString(16).padStart(16, "0");
}
export async function frames(video: Buffer) {
  const path = await mkdtemp(join(tmpdir(), "scout-"));
  try {
    await writeFile(join(path, "input"), video);
    await promisify(execFile)(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,webm",
        "-threads",
        "1",
        "-i",
        "input",
        "-an",
        "-vf",
        "fps=1/5:round=up,scale=640:-2",
        "-frames:v",
        "8",
        "%02d.jpg",
      ],
      { cwd: path, timeout: 30000 },
    );
    return Promise.all(
      (await readdir(path))
        .filter((n) => n.endsWith(".jpg"))
        .sort()
        .map((f) => readFile(join(path, f))),
    );
  } finally {
    await rm(path, { force: true, recursive: true });
  }
}
export async function inspect(id: string, c: Config, vision: boolean) {
  const l = card(id),
    images: Buffer[] = [],
    hashes: string[] = [];
  let failed = 0;
  const add = async (b: Buffer) => {
    const image = await sharp(b, { limitInputPixels: 36000000 })
      .rotate()
      .resize(960, 960, { fit: "inside", withoutEnlargement: true })
      .jpeg()
      .toBuffer();
    hashes.push(await hash(image));
    images.push(image);
  };
  for (const src of l.photos.slice(0, 12))
    try {
      await add(await load(src, c, 10000000));
    } catch {
      failed++;
    }
  for (const v of l.videos.slice(0, 2))
    try {
      for (const b of await frames(await load(v, c, 64000000))) await add(b);
    } catch {
      failed++;
    }
  if (!images.length) throw Error("no accessible frames");
  const analysis = vision
    ? await ask(
        "inspector",
        {
          count: images.length,
          unreadable: failed,
          bedrooms: c.bedrooms,
          bathrooms: c.bathrooms,
        },
        c,
        images,
      )
    : l.analysis;
  change(id, { analysis, hashes }, l.revision);
  return { frames: images.length, failed };
}
