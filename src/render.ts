/**
 * Turns the world into XPM2 images for the bar's `xpmbitmap` element: one character per pixel, up to 32 colors.
 *
 * Pure logic, tested on Node. Every particle keeps its own tone, so sand shows its grains; water glints on its surface
 * and ripples now and then, fire flickers from white-hot to red as it dies, lava churns slowly.
 */
import { EMPTY, FIRE, LAVA, OIL, PLANT, ROOTED, SAND, SEED, SPARK, STEAM, STONE, WALL, WATER, WOOD, type World } from "./sim.ts";

/**
 * Each material's tones. Sand and water are lit from above: a light top surface, darker the deeper they lie, with a
 * grain or a ripple of their own here and there. 31 colors and the transparent one: the most an XPM may have.
 */
export const COLORS: Record<number, readonly string[]> = {
  [SAND]: ["#F6D98A", "#E6BD62", "#D2A44E", "#B9893B"],
  [WATER]: ["#9CCBFF", "#3B82F6", "#2B6BE6", "#1E4FC8", "#6EA8FF"],
  [STONE]: ["#A3A8B2", "#80858F", "#5F646E"],
  [FIRE]: ["#FFF6C4", "#FFC23C", "#FF7A1A", "#D9320E"],
  [PLANT]: ["#46C653", "#2F9E3D", "#21802F", "#A6F07A"],
  [LAVA]: ["#FF5A1F", "#E8380C", "#FF9A3A"],
  [STEAM]: ["#C3D3E3", "#8EA1B6"],
  [OIL]: ["#96683C", "#6E4A2A"],
  [SEED]: ["#D6B27A"],
  [WALL]: ["#9CC0E6"],
  [WOOD]: ["#9A6534"],
};

/** The emitter's own color while nothing is poured: white. */
export const CURSOR = "#FFFFFF";

const CODES = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ";

/** The palette as XPM lines, and the first character code of each material's tones. */
const BASE: number[] = [];
const PALETTE: string[] = [];
(() => {
  let n = 0;
  for (let t = 1; t <= 11; t++) {
    BASE[t] = CODES.charCodeAt(n);
    for (const c of COLORS[t]) PALETTE.push(`${CODES[n++]} c ${c}`);
  }
  PALETTE.push(`${CODES[n]} c ${CURSOR}`);
  BASE[0] = CODES.charCodeAt(n);
})();

const DOT = ".".charCodeAt(0);
const CURSOR_CODE = BASE[0];

/** The character for one cell: its material's tone, picked from the particle's own shade, the frame and its neighbours. */
function code(world: World, i: number, frame: number): number {
  const t = world.type[i];
  if (t === EMPTY) return DOT;
  const s = world.shade[i];
  const base = BASE[t];
  switch (t) {
    case SAND: {
      // The top grain catches the light; below it two shades of grain, darker in the lowest rows.
      const above = i >= world.w ? world.type[i - world.w] : EMPTY;
      if (above === EMPTY || above === FIRE || above === STEAM) return base + ((s & 7) === 0 ? 1 : 0);
      const y = (i / world.w) | 0;
      return base + 1 + (s & 1) + (y >= world.h - 4 && (s & 2) === 0 ? 1 : 0);
    }
    case WATER: {
      // A bright surface that glints now and then; below it the water deepens and ripples slowly.
      const above = i >= world.w ? world.type[i - world.w] : EMPTY;
      if (above !== WATER && above !== OIL) return base + ((s + (frame >> 2)) % 9 === 0 ? 4 : 0);
      if ((s + (frame >> 3)) % 11 === 0) return base + 4;
      const y = (i / world.w) | 0;
      return base + (y >= world.h - 3 ? 3 : 1 + (s & 1));
    }
    case FIRE: {
      let life = world.life[i];
      if (life >= SPARK) return base;
      // Burning fuel glows orange to red as it burns down; flames go from yellow-white to red as they rise and die.
      const heat = life >= ROOTED ? ((life -= ROOTED), life > 20 ? 1 : life > 8 ? 2 : 3) : life > 7 ? 0 : life > 4 ? 1 : life > 2 ? 2 : 3;
      // A flicker: one tone up or down from frame to frame.
      const f = heat + (((s + frame) & 3) === 0 ? 1 : 0) - (((s + frame) & 7) === 1 ? 1 : 0);
      return base + (f < 0 ? 0 : f > 3 ? 3 : f);
    }
    case PLANT:
      return base + (world.life[i] > 0 ? 3 : s % 3);
    case LAVA:
      return base + ((s + (frame >> 3)) % 3);
    case STONE:
      return base + (s % 3);
    case STEAM:
    case OIL:
      return base + (s & 1);
    default:
      return base;
  }
}

/** Materials that change their look from frame to frame, so their rows are drawn again even when nothing moved. */
function animated(t: number): boolean {
  return t === WATER || t === FIRE || t === LAVA || t === STEAM;
}

/**
 * Draws a world as XPM2 images, frame after frame. Rows are kept between frames: only the rows the world changed, and
 * every other frame the rows with water, fire or lava in them, are built again. The bar's CPU is small.
 */
export class Painter {
  private readonly world: World;
  private readonly rows: string[] = [];
  private readonly anim: Uint8Array;
  private readonly line: number[];
  private readonly head: string;

  constructor(world: World) {
    this.world = world;
    this.anim = new Uint8Array(world.h);
    this.line = new Array(world.w);
    this.head = ["! XPM2", `${world.w} ${world.h} ${PALETTE.length + 1} 1`, ". c none", ...PALETTE].join("\n");
    for (let y = 0; y < world.h; y++) this.rows.push("");
    world.dirty.fill(1);
  }

  /** Everything again on the next frame. */
  invalidate(): void {
    this.world.dirty.fill(1);
  }

  /**
   * The world's image. `cursor`, when 0 or more, marks that column of the top row with the emitter, drawn in
   * `cursorTone`: a material, whose first tone it takes, or `EMPTY` for white.
   */
  paint(frame: number, cursor = -1, cursorTone = EMPTY): string {
    const world = this.world;
    const w = world.w;
    const line = this.line;
    const shimmer = (frame & 1) === 0;
    // A row is built again when it changed, when the row above changed (which grains lie on top), when it shimmers.
    let above = 0;
    for (let y = 0; y < world.h; y++) {
      const changed = world.dirty[y];
      world.dirty[y] = 0;
      const build = changed === 1 || above === 1 || (shimmer && this.anim[y] === 1) || (y === 0 && cursor >= 0);
      above = changed;
      if (!build) continue;
      const off = y * w;
      let anim = 0;
      for (let x = 0; x < w; x++) {
        const t = world.type[off + x];
        if (t === EMPTY) {
          line[x] = DOT;
          continue;
        }
        if (animated(t)) anim = 1;
        line[x] = code(world, off + x, frame);
      }
      this.anim[y] = anim;
      if (y === 0 && cursor >= 0 && cursor < w) line[cursor] = cursorTone === EMPTY ? CURSOR_CODE : BASE[cursorTone];
      this.rows[y] = String.fromCharCode.apply(null, line);
    }
    return `${this.head}\n${this.rows.join("\n")}`;
  }
}

/** The whole world as one XPM2 image, drawn from scratch. */
export function xpm(world: World, frame: number, cursor = -1, cursorTone = EMPTY): string {
  return new Painter(world).paint(frame, cursor, cursorTone);
}

/** The sky behind the world, top to bottom: a desert night that warms towards the horizon. */
const SKY = ["#0B1230", "#111A3D", "#18214A", "#212757", "#2C2B60", "#392E66", "#472F66"];
/** A 4×4 ordered dither: the gradient blends from one tone to the next with no visible bands. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const STARS: readonly (readonly [number, number, string])[] = [
  [5, 1, "*"], [17, 3, "+"], [29, 0, "+"], [41, 2, "*"], [52, 4, "+"], [9, 5, "+"], [35, 6, "+"], [70, 1, "+"], [24, 7, "+"], [58, 0, "*"],
];

/**
 * The background, drawn once and sent once: a dithered night sky with a few stars and a crescent moon. The world is
 * drawn over it with its empty cells transparent, so the sky costs nothing per frame.
 */
export function sky(w: number, h: number): string {
  const head = ["! XPM2", `${w} ${h} ${SKY.length + 4} 1`];
  for (let k = 0; k < SKY.length; k++) head.push(`${k} c ${SKY[k]}`);
  head.push("* c #E8ECFF", "+ c #8790C4", "m c #F4E7B4", "n c #A89C78");
  const rows: string[][] = [];
  for (let y = 0; y < h; y++) {
    const pos = (y / (h - 1)) * (SKY.length - 1);
    const lo = Math.floor(pos);
    const frac = pos - lo;
    const row: string[] = [];
    for (let x = 0; x < w; x++) {
      const up = frac * 16 > BAYER[(y & 3) * 4 + (x & 3)] && lo + 1 < SKY.length;
      row.push(String(up ? lo + 1 : lo));
    }
    rows.push(row);
  }
  for (const [x, y, c] of STARS) if (x < w && y < h) rows[y][x] = c;
  // A crescent moon near the top right.
  const moon: readonly (readonly [number, number, string])[] = [
    [63, 1, "n"], [64, 1, "m"], [62, 2, "m"], [63, 2, "n"], [62, 3, "m"], [63, 3, "n"], [63, 4, "n"], [64, 4, "m"],
  ];
  for (const [x, y, c] of moon) if (x < w && y < h) rows[y][x] = c;
  return [...head, ...rows.map((r) => r.join(""))].join("\n");
}

/**
 * An XPM image at twice its size, for the back display. The rows are doubled with a native regular expression and
 * repeated, so it costs a few string operations, not a loop over every pixel.
 */
export function double(image: string): string {
  const lines = image.split("\n");
  const dims = lines[1].split(" ");
  const colors = Number(dims[2]);
  const out = [lines[0], `${Number(dims[0]) * 2} ${Number(dims[1]) * 2} ${dims[2]} ${dims[3]}`];
  for (let k = 2; k < 2 + colors; k++) out.push(lines[k]);
  for (let k = 2 + colors; k < lines.length; k++) {
    const row = lines[k].replace(/./g, "$&$&");
    out.push(row, row);
  }
  return out.join("\n");
}

/** The swatch's shape: L lit (top right), M middle, D shadow (bottom left). */
const SWATCH = [".MLL.", "MMMLL", "MMMML", "DMMMM", ".DDM."];
const ERASER = [".WWW.", "W...W", "W...W", "W...W", ".WWW."];
const DRAIN = ["..W..", "..W..", "W.W.W", ".WWW.", "..W.."];

/**
 * A 5×5 swatch of a material, shaded like a grain lit from the top right, for the label that names it. A material
 * number that has no colors gets the eraser's ring when `tool` is `EMPTY`, else the drain's arrow.
 */
export function swatch(tool: number): string {
  const tones = COLORS[tool];
  if (!tones) {
    const rows = tool === EMPTY ? ERASER : DRAIN;
    return ["! XPM2", "5 5 2 1", ". c none", "W c #FFFFFF", ...rows].join("\n");
  }
  const light = tones[0];
  const mid = tones[Math.min(1, tones.length - 1)];
  const dark = tones[tool === SAND || tool === WATER ? 3 : tones.length - 1];
  return ["! XPM2", "5 5 4 1", ". c none", `L c ${light}`, `M c ${mid}`, `D c ${dark}`, ...SWATCH].join("\n");
}
