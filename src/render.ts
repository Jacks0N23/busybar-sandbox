/**
 * Turns the world into XPM2 images for the bar's `xpmbitmap` element: one character per pixel, up to 32 colors.
 *
 * Pure logic, tested on Node. Every particle keeps its own tone, so sand shows its grains; water glints on its surface
 * and ripples now and then, fire flickers from white-hot to red as it dies, lava churns slowly.
 */
import { EMPTY, FIRE, LAVA, OIL, PLANT, ROOTED, SAND, SEED, SPARK, STEAM, STONE, WALL, WATER, WOOD, type World } from "./sim.ts";

/** Each material's tones, darkest last where it matters. */
export const COLORS: Record<number, readonly string[]> = {
  [SAND]: ["#E9C46A", "#D8AE52", "#C4963E"],
  [WATER]: ["#1D4ED8", "#2563EB", "#1E40AF", "#7DB4FF"],
  [STONE]: ["#8A8F98", "#6B7079", "#545862"],
  [FIRE]: ["#FFF3B0", "#FFC23C", "#FF7A1A", "#D9320E"],
  [PLANT]: ["#3DBE4A", "#2C9A3A", "#1F7A2E", "#9BEA6B"],
  [LAVA]: ["#FF5A1F", "#F03A0C", "#FF8C2E"],
  [STEAM]: ["#AFC3D6", "#7F93A8"],
  [OIL]: ["#6B4A2A", "#4A321C"],
  [SEED]: ["#C9A36B"],
  [WALL]: ["#5C7896"],
  [WOOD]: ["#8C5A2E"],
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
    case SAND:
      return base + (s % 3);
    case WATER: {
      // The surface catches the light; below it the water ripples now and then.
      const above = i >= world.w ? world.type[i - world.w] : EMPTY;
      if (above !== WATER && above !== OIL) return base + ((s + (frame >> 2)) % 5 === 0 ? 0 : 3);
      return base + ((s + (frame >> 3)) % 7 === 0 ? 1 : s % 3 === 0 ? 2 : 0);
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
    for (let y = 0; y < world.h; y++) {
      if (world.dirty[y] === 0 && !(shimmer && this.anim[y] === 1) && !(y === 0 && cursor >= 0)) continue;
      world.dirty[y] = 0;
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

/** Grays for the back display, by material: bright for fire and lava, dark for oil and stone. */
const GRAY: readonly string[] = ["", "B", "6", "5", "F", "8", "D", "4", "3", "7", "A", "6"];

/**
 * The world in 16 grays at `scale`× for the back display: a small live picture of what the front shows.
 */
export function grayXpm(world: World, scale: number): string {
  const w = world.w * scale;
  const h = world.h * scale;
  const rows: string[] = ["! XPM2", `${w} ${h} 11 1`, ". c none"];
  const used = ["3", "4", "5", "6", "7", "8", "A", "B", "D", "F"];
  for (const g of used) rows.push(`${g} c #${g}${g}${g}${g}${g}${g}`);
  for (let y = 0; y < world.h; y++) {
    let line = "";
    for (let x = 0; x < world.w; x++) {
      const t = world.type[y * world.w + x];
      const c = t === EMPTY ? "." : GRAY[t];
      for (let k = 0; k < scale; k++) line += c;
    }
    for (let k = 0; k < scale; k++) rows.push(line);
  }
  return rows.join("\n");
}
