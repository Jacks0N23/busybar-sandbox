/**
 * The sky behind the world: day, sunset or night, by the bar's local time or as set on the bar's web page.
 *
 * Each sky is a dithered gradient with its own sun, moon, stars or clouds, drawn once as an XPM image and sent once.
 * Each also brings the colors that read well on it: the label text and its outline, the timer, the idle emitter, and
 * the few material tones that would vanish against it (steam on a pale sky, the glass of the hourglass). Pure logic,
 * tested on Node.
 */
import { STEAM, WALL, WATER } from "./sim.ts";

export type SkyName = "day" | "sunset" | "night";

export interface Theme {
  readonly name: SkyName;
  /** The background image, 72×16. */
  readonly image: string;
  /** Label and main text, its outline (the sky's own color, unseen against it), secondary text, the timer. */
  readonly text: string;
  readonly outline: string;
  readonly dim: string;
  readonly accent: string;
  /** The idle emitter, and material tones replaced on this sky: material → its tones. */
  readonly cursor: string;
  readonly tones: Readonly<Record<number, readonly string[]>>;
}

/** Pixels drawn over the gradient: x, y, color key. */
type Deco = readonly (readonly [number, number, string])[];

interface Spec {
  readonly stops: readonly string[];
  readonly keys: Readonly<Record<string, string>>;
  readonly deco: Deco;
  readonly text: string;
  readonly outline: string;
  readonly dim: string;
  readonly accent: string;
  readonly cursor: string;
  readonly tones: Readonly<Record<number, readonly string[]>>;
}

/** A 4×4 ordered dither: the gradient blends from one tone to the next with no visible bands. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** A disc of five by five, lit in the middle. */
function disc(x0: number, y0: number, rim: string, core: string): Deco {
  const shape = [".sss.", "sSSSs", "sSSSs", "sSSSs", ".sss."];
  const out: [number, number, string][] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
    const c = shape[y][x];
    if (c !== ".") out.push([x0 + x, y0 + y, c === "S" ? core : rim]);
  }
  return out;
}

/** A small cloud: a bright top and a shaded base. */
function cloud(x0: number, y0: number, width: number): Deco {
  const out: [number, number, string][] = [];
  for (let x = 1; x < width - 1; x++) out.push([x0 + x, y0, "w"]);
  for (let x = 0; x < width; x++) out.push([x0 + x, y0 + 1, x === 0 || x === width - 1 ? "v" : "w"]);
  for (let x = 1; x < width; x++) out.push([x0 + x, y0 + 2, "v"]);
  return out;
}

const SPECS: Readonly<Record<SkyName, Spec>> = {
  night: {
    stops: ["#0B1230", "#111A3D", "#18214A", "#212757", "#2C2B60", "#392E66", "#472F66"],
    keys: { "*": "#E8ECFF", "+": "#8790C4", m: "#F4E7B4", n: "#A89C78" },
    deco: [
      [5, 1, "*"], [17, 3, "+"], [29, 0, "+"], [41, 2, "*"], [52, 4, "+"], [9, 5, "+"], [35, 6, "+"], [57, 1, "+"], [24, 7, "+"], [47, 0, "*"],
      // A crescent moon in the top right corner.
      [66, 1, "n"], [67, 1, "m"], [65, 2, "m"], [66, 2, "n"], [65, 3, "m"], [66, 3, "n"], [66, 4, "n"], [67, 4, "m"],
    ],
    text: "#FFFFFF",
    outline: "#0B1230",
    dim: "#FFFFFF99",
    accent: "#E9C46A",
    cursor: "#FFFFFF",
    tones: {},
  },
  sunset: {
    stops: ["#1A1D48", "#2E2560", "#4E2C6E", "#7A3374", "#A63E6E", "#CF5866", "#E87560"],
    keys: { "+": "#8C88C8", s: "#FFB46A", S: "#FFE3A0" },
    deco: [
      [7, 1, "+"], [22, 0, "+"], [38, 2, "+"], [51, 0, "+"],
      // The sun going down on the right, right of where labels end.
      ...disc(63, 6, "s", "S"),
    ],
    text: "#FFFFFF",
    outline: "#1A1D48",
    dim: "#FFFFFFAA",
    accent: "#FFE08A",
    cursor: "#FFFFFF",
    tones: {},
  },
  day: {
    stops: ["#4F93E3", "#64A3EA", "#7CB4EF", "#95C4F3", "#ADD3F6", "#C3E0F8"],
    keys: { s: "#FFC93C", S: "#FFF2A8", w: "#FFFFFF", v: "#D6E7F8" },
    // Clouds low, under the line where labels show; the sun right of where they end.
    deco: [...cloud(12, 8, 7), ...cloud(38, 7, 5), ...disc(63, 1, "s", "S")],
    text: "#14254A",
    outline: "#8CC0F0",
    dim: "#14254AB0",
    accent: "#7A4E00",
    cursor: "#14254A",
    // Pale steam and a pale water surface would vanish against a day sky: grayer steam, a deeper surface, darker glass.
    tones: {
      [STEAM]: ["#8E9DB0", "#6F7F94"],
      [WATER]: ["#5E9CF0", "#3B82F6", "#2B6BE6", "#1E4FC8", "#7FB2F5"],
      [WALL]: ["#3F6C9E"],
    },
  },
};

/**
 * The sky's XPM image. Built one row at a time from character codes in a single reused array: on the bar's small heap,
 * a picture made of a thousand one-letter strings would cost more than the picture itself.
 */
function image(spec: Spec, w: number, h: number): string {
  const keys = Object.keys(spec.keys);
  const out = ["! XPM2", `${w} ${h} ${spec.stops.length + keys.length} 1`];
  for (let k = 0; k < spec.stops.length; k++) out.push(`${k} c ${spec.stops[k]}`);
  for (const key of keys) out.push(`${key} c ${spec.keys[key]}`);
  const zero = "0".charCodeAt(0);
  const line: number[] = new Array(w);
  for (let y = 0; y < h; y++) {
    const pos = (y / (h - 1)) * (spec.stops.length - 1);
    const lo = Math.floor(pos);
    const frac = pos - lo;
    for (let x = 0; x < w; x++) {
      const up = frac * 16 > BAYER[(y & 3) * 4 + (x & 3)] && lo + 1 < spec.stops.length;
      line[x] = zero + (up ? lo + 1 : lo);
    }
    for (const [x, dy, c] of spec.deco) if (dy === y && x >= 0 && x < w) line[x] = c.charCodeAt(0);
    out.push(String.fromCharCode.apply(null, line));
  }
  return out.join("\n");
}

let current: Theme | null = null;

/** The theme of a sky. Only the current one is kept: a sky changes a few times a day. */
export function theme(name: SkyName): Theme {
  if (current !== null && current.name === name) return current;
  const spec = SPECS[name];
  current = { name, image: image(spec, 72, 16), text: spec.text, outline: spec.outline, dim: spec.dim, accent: spec.accent, cursor: spec.cursor, tones: spec.tones };
  return current;
}

/** Labels on the right end before this column: the sun or the moon sits right of it. */
export const LABEL_RIGHT = 60;

/** The sky for a local time, in minutes since midnight: sunset light from 5:00 and from 18:00, day from 7:30, night from 21:00. */
export function skyAt(minutes: number): SkyName {
  if (minutes >= 21 * 60 || minutes < 5 * 60) return "night";
  if (minutes < 7 * 60 + 30 || minutes >= 18 * 60) return "sunset";
  return "day";
}

/**
 * The offset from UTC in minutes of a timestamp the bar gives, such as "2025-10-02T14:30:45+04:00" or "...Z". Null when
 * there is none to read.
 */
export function offsetOf(timestamp: string): number | null {
  if (timestamp.charAt(timestamp.length - 1) === "Z") return 0;
  const m = /([+-])(\d\d):?(\d\d)$/.exec(timestamp);
  if (m === null) return null;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === "-" ? -minutes : minutes;
}

/** Minutes since local midnight at UTC time `ms`, for an offset in minutes. */
export function localMinutes(ms: number, offset: number): number {
  const m = (Math.floor(ms / 60000) + offset) % 1440;
  return m < 0 ? m + 1440 : m;
}
