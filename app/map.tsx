import type { Snapshot } from "../lib/api";
import { useState } from "react";
type Row = Snapshot["cards"][number];
function project([lat, lon]: number[]) {
  const y = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(y)) / Math.PI) / 2];
}
export default function MapView({
  cards,
  tiles,
  open,
  ru,
}: {
  cards: Row[];
  tiles: boolean;
  open: (s: string) => void;
  ru: boolean;
}) {
  const [zoom, setZoom] = useState(0);
  const pins = cards
    .filter((l) => l.point)
    .map((l) => ({ l, p: project(l.point!) }));
  if (!pins.length) return <p>{ru ? "Нет координат" : "No pins yet"}</p>;
  const mid = [0, 1].map(
    (i) =>
      (Math.min(...pins.map((r) => r.p[i])) +
        Math.max(...pins.map((r) => r.p[i]))) /
      2,
  );
  const spread = Math.max(
    0.000015,
    ...pins.flatMap((r) => r.p.map((v, i) => Math.abs(v - mid[i]))),
  );
  const level = Math.max(
    1,
    Math.min(18, Math.floor(Math.log2(0.58 / spread)) + zoom),
  );
  const scale = 2 ** level;
  const [x, y] = mid.map((v) => v * scale);
  return (
    <>
      <div className="map">
        {tiles &&
          Array.from({ length: 35 }, (_, i) => {
            const a = Math.floor(x) - 3 + (i % 7),
              b = Math.floor(y) - 2 + Math.floor(i / 7);
            return (
              <img
                key={i}
                alt=""
                width={256}
                height={256}
                style={{
                  left: "calc(50% + " + (a - x) * 256 + "px)",
                  top: "calc(50% + " + (b - y) * 256 + "px)",
                }}
                src={
                  "https://tile.openstreetmap.org/" +
                  level +
                  "/" +
                  a +
                  "/" +
                  b +
                  ".png"
                }
              />
            );
          })}
        {pins.map(({ l, p }, i) => (
          <button
            className="pin"
            key={l.id}
            title={l.title + " · " + l.precision}
            style={{
              left: "calc(50% + " + (p[0] * scale - x) * 256 + "px)",
              top: "calc(50% + " + (p[1] * scale - y) * 256 + "px)",
            }}
            onClick={() => open(l.id)}
          >
            {l.precision !== "exact" ? "≈" : ""}
            {i + 1}
          </button>
        ))}
        <div className="zoom">
          <button onClick={() => setZoom(zoom + 1)}>+</button>
          <button onClick={() => setZoom(zoom - 1)}>-</button>
        </div>
        <small>
          {tiles ? (
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap contributors
            </a>
          ) : ru ? (
            "Схема по координатам · ≈ неточная метка"
          ) : (
            "Offline coordinates · ≈ approximate"
          )}
        </small>
      </div>
      <div className="line">
        {pins.map(({ l }, i) => (
          <button key={l.id} onClick={() => open(l.id)}>
            {i + 1}. {l.title}
          </button>
        ))}
      </div>
    </>
  );
}
