import sharp from "sharp";
import { join } from "node:path";
import { prepare, dir, type Config } from "./model.ts";
import { ingest } from "./store.ts";
// Generated illustrations, no property photography or real addresses.
export async function demo(c: Config) {
  prepare();
  const ads = [];
  const isVN = c.country === "VN",
    isPT = c.country === "PT";
  const center = isVN ? [16.06, 108.23] : isPT ? [38.72, -9.14] : [0, 0];
  for (const [i, title] of [
    "Garden studio house",
    "Courtyard & terrace",
    "Blue shutters",
    "The reading room",
    "Harbour loft",
    "Garden studio house",
  ].entries()) {
    const n = i === 5 ? 0 : i;
    const [sky, wall, roof] = [
      ["#c5dfd2", "#fff0cc", "#ba573a"],
      ["#f5dbbc", "#fff6e4", "#21685b"],
      ["#bdd8eb", "#e6ece8", "#245277"],
      ["#e9bc9b", "#fff6dd", "#86442b"],
      ["#dbd4eb", "#f3e8ec", "#493763"],
    ][n];
    const name = "demo-" + n + ".jpg";
    const x = 140 + n * 22;
    const art = `<svg width="900" height="540" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="540" fill="${sky}"/><circle cx="${680 - 85 * n}" cy="118" r="69" fill="#fff5d5"/><path d="M0 390 Q220 40 520 340 T960 260 V540H0" fill="#799880"/><path d="M0 460 Q500 315 900 380 V540H0" fill="#254e43"/><g transform="translate(${x} 0)"><rect y="216" width="498" height="225" fill="${wall}"/><path fill="${roof}" d="M-26 220 L${100 + n * 60} 95 H390 L530 220Z"/><rect x="47" y="261" width="110" height="180" fill="${roof}"/>${[202, 330].map((i) => '<rect x="' + i + '" y="261" width="96" height="103" fill="#27414a" stroke="' + roof + '" stroke-width="12"/>').join("")}<path d="M90 441 L195 540 H0 L50 441" fill="#d8cab1"/></g><ellipse cx="${715 + n * 25}" cy="318" rx="59" ry="123" fill="#427361"/><text x="35" y="500" font-family="sans-serif" font-size="18" letter-spacing="5" fill="white">DEMO / 0${n + 1}</text></svg>`;
    await sharp(Buffer.from(art))
      .jpeg()
      .toFile(join(dir, "media", name));
    ads.push({
      externalId: "sample-" + i,
      title,
      price: Math.max(
        1,
        Math.round(c.budget * [0.82, 0.94, 0.69, 0.9, 1.1, 0.87][i]),
      ),
      currency: c.currency,
      area: c.areas[n % c.areas.length] || ["North", "West", "East"][n % 3],
      status: "available",
      beds: c.bedrooms + (n % 2),
      baths: c.bathrooms,
      point: [center[0] + n * 0.006, center[1] + Math.sin(n) * 0.012],
      precision: "district",
      tags: [
        ["quiet", "office"],
        ["terrace", "dryer"],
        ["renovated"],
        ["quiet", "terrace", "office"],
        ["pool"],
      ][n],
      photos: [name],
      contact: "Demo agent " + (i + 1),
      deposit: 1,
      advance: 3,
    });
  }
  return ingest("demo", ads, c);
}
