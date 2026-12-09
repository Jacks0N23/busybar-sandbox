/**
 * Renders attract mode to PNG frames on Node, 8× enlarged, to judge the look without a BUSY Bar:
 * `node tests/preview.ts <out-folder> [steps] [every] [day|sunset|night]`.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { World } from "../src/sim.ts";
import { Director, FOREST, FOREST_GROW, landscape } from "../src/attract.ts";
import { Painter } from "../src/render.ts";
import { theme, type SkyName } from "../src/sky.ts";

const out = process.argv[2] ?? "preview";
const steps = Number(process.argv[3] ?? 3000);
const every = Number(process.argv[4] ?? 100);
const S = 8;

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** An XPM image as rows of RGB, `null` where it is transparent. */
function decode(image: string): (number[] | null)[][] {
  const lines = image.split("\n");
  const n = Number(lines[1].split(" ")[2]);
  const pal = new Map<string, number[] | null>();
  for (const l of lines.slice(2, 2 + n)) {
    const hex = l.slice(4);
    pal.set(l[0], hex === "none" ? null : [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  }
  return lines.slice(2 + n).map((r) => [...r].map((ch) => pal.get(ch)!));
}

const SKY = theme((process.argv[5] ?? "night") as SkyName);
const BACK = decode(SKY.image);

function png(image: string): Buffer {
  const front = decode(image);
  const h = front.length;
  const w = front[0].length;
  const W = w * S;
  const H = h * S;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      // A thin dark gap between LEDs, as on the bar.
      const inset = x % S === 0 || y % S === 0 || x % S === S - 1 || y % S === S - 1;
      const c = front[Math.floor(y / S)][Math.floor(x / S)] ?? BACK[Math.floor(y / S)][Math.floor(x / S)] ?? [0, 0, 0];
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = inset ? c[0] * 0.25 : c[0];
      raw[o + 1] = inset ? c[1] * 0.25 : c[1];
      raw[o + 2] = inset ? c[2] * 0.25 : c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
}

mkdirSync(out, { recursive: true });
const world = new World(72, 16, 11);
landscape(world, 3);
const director = new Director(FOREST, FOREST_GROW);
const painter = new Painter(world);
painter.colors(SKY.tones, SKY.cursor);
for (let i = 1; i <= steps; i++) {
  director.step(world);
  world.step();
  if (i % every === 0) writeFileSync(`${out}/${String(i).padStart(5, "0")}-s${director.scene}.png`, png(painter.paint(i, director.x, director.tool)));
}
