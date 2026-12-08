/**
 * The falling-sand world: a grid of cells, one material each, stepped by simple local rules.
 *
 * Pure logic, no BUSY Bar API, so it runs and is tested on Node too. Typed arrays and one pass per step keep it cheap
 * for the bar's JerryScript runtime: the grid is scanned from the bottom row up, alternating the direction along each
 * row, and every cell that moved is stamped so it moves only once per step.
 */

export const EMPTY = 0;
export const SAND = 1;
export const WATER = 2;
export const STONE = 3;
export const FIRE = 4;
export const PLANT = 5;
export const LAVA = 6;
export const STEAM = 7;
export const OIL = 8;
export const WALL = 9;
export const SEED = 10;
export const WOOD = 11;

/** A fire cell with `life` at or above this is a falling spark: it drops until it lands, then burns. */
export const SPARK = 128;
/** A fire cell with `life` from this up to `SPARK` burns on its fuel: it stays put and throws flames up. Below: a flame. */
export const ROOTED = 64;

/** How heavy each material is: a falling one sinks through a lighter fluid or gas. Solids that never move: -1. */
const DENSITY = [0, 5, 3, 6, 0, -1, 4, 0, 2, -1, 5, -1];
/** Materials that something heavier can push aside: empty space, gases and liquids. */
const FLUID = [1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 0, 0];

const RAND_MASK = 4095;
/** Random bytes and random thousandths, made once with xorshift32 at load. */
const RAND = new Uint8Array(RAND_MASK + 1);
const CHANCE = new Uint16Array(RAND_MASK + 1);
(() => {
  let s = 2463534242;
  for (let i = 0; i <= RAND_MASK; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    RAND[i] = s & 255;
    CHANCE[i] = (s >>> 8) % 1000;
  }
})();

export class World {
  readonly w: number;
  readonly h: number;
  /** The material of each cell, row by row from the top left. */
  readonly type: Uint8Array;
  /** A random tone per particle, fixed for its life: grains of sand in a few shades, ripples in water. */
  readonly shade: Uint8Array;
  /** Steps left for fire and steam; growth left for a plant tip. */
  readonly life: Uint8Array;
  private readonly stamp: Uint8Array;
  /** Rows where something changed in the last step: only they and their neighbours are stepped next time. */
  private readonly touched: Uint8Array;
  private readonly active: Uint8Array;
  /** The columns touched in each row, and the span stepped in it now. */
  private readonly lo: Uint8Array;
  private readonly hi: Uint8Array;
  private readonly spanLo: Uint8Array;
  private readonly spanHi: Uint8Array;
  /** Rows changed since the renderer last drew them; the renderer clears the flags. */
  readonly dirty: Uint8Array;
  private clock = 1;
  private ri: number;
  /** How many cells moved or changed in the last step: zero once everything has settled. */
  moved = 0;

  constructor(w: number, h: number, seed = 1) {
    this.w = w;
    this.h = h;
    const n = w * h;
    this.type = new Uint8Array(n);
    this.shade = new Uint8Array(n);
    this.life = new Uint8Array(n);
    this.stamp = new Uint8Array(n);
    this.touched = new Uint8Array(h).fill(1);
    this.active = new Uint8Array(h);
    this.lo = new Uint8Array(h);
    this.hi = new Uint8Array(h).fill(w - 1);
    this.spanLo = new Uint8Array(h);
    this.spanHi = new Uint8Array(h);
    this.dirty = new Uint8Array(h).fill(1);
    this.ri = seed & RAND_MASK;
  }

  /**
   * A random integer from 0 to n-1, n at most 256. Read from a table made once: on the bar's runtime a 32-bit
   * generator costs a heap number per call, a table lookup costs nothing.
   */
  rand(n: number): number {
    this.ri = (this.ri + 1) & RAND_MASK;
    return RAND[this.ri] % n;
  }

  /** Notes that the row of cell `i` changed: it is stepped and redrawn. */
  private mark(i: number): void {
    const y = (i / this.w) | 0;
    const x = i - y * this.w;
    if (this.touched[y] === 0) {
      this.touched[y] = 1;
      this.lo[y] = x;
      this.hi[y] = x;
    } else if (x < this.lo[y]) this.lo[y] = x;
    else if (x > this.hi[y]) this.hi[y] = x;
    this.dirty[y] = 1;
  }

  /** Every row stepped and drawn whole next time. */
  private wakeAll(): void {
    this.touched.fill(1);
    this.lo.fill(0);
    this.hi.fill(this.w - 1);
    this.dirty.fill(1);
  }

  /** True with the chance `p` in 1000. */
  chance(p: number): boolean {
    this.ri = (this.ri + 1) & RAND_MASK;
    return CHANCE[this.ri] < p;
  }

  at(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return WALL;
    return this.type[y * this.w + x];
  }

  /** Puts a fresh particle of `t` at (x, y): a new tone, and the life its material starts with. */
  set(x: number, y: number, t: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.put(y * this.w + x, t);
  }

  private put(i: number, t: number): void {
    this.type[i] = t;
    this.shade[i] = this.rand(256);
    this.life[i] = t === FIRE ? 8 + this.rand(14) : t === STEAM ? 40 + this.rand(60) : 0;
    this.stamp[i] = this.clock;
    this.mark(i);
  }

  clear(): void {
    this.type.fill(EMPTY);
    this.life.fill(0);
    this.wakeAll();
  }

  /** Particles on the grid, walls and frames left out. */
  count(): number {
    let n = 0;
    const t = this.type;
    for (let i = 0; i < t.length; i++) if (t[i] !== EMPTY && t[i] !== WALL && t[i] !== WOOD) n++;
    return n;
  }

  /**
   * Pours `t` from the top row around column `x`: a stream a few grains wide. `EMPTY` erases instead: it takes the
   * topmost particle out of the columns under `x`, digging down.
   */
  pour(x: number, t: number): void {
    if (t === EMPTY) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = x + dx;
        if (cx < 0 || cx >= this.w) continue;
        for (let y = 0; y < this.h; y++) {
          const i = y * this.w + cx;
          const c = this.type[i];
          if (c === WALL || c === WOOD) break;
          if (c !== EMPTY) {
            this.type[i] = EMPTY;
            this.mark(i);
            this.moved++;
            break;
          }
        }
      }
      return;
    }
    const width = t === STONE ? 0 : 1;
    for (let dx = -width; dx <= width; dx++) {
      const cx = x + dx;
      if (cx < 0 || cx >= this.w || this.type[cx] !== EMPTY) continue;
      // A stream, not a block: a few grains per step, more in the middle.
      if (dx !== 0 && !this.chance(350)) continue;
      if (dx === 0 && t !== WATER && t !== OIL && !this.chance(700)) continue;
      this.put(cx, t);
      if (t === FIRE) this.life[cx] = SPARK + this.rand(20);
      this.moved++;
    }
  }

  /** Lets everything on the bottom row fall out of the world: a few steps of it empty the screen. */
  drain(): void {
    const base = (this.h - 1) * this.w;
    for (let x = 0; x < this.w; x++) {
      const c = this.type[base + x];
      if (c !== EMPTY && c !== WALL && c !== WOOD) {
        this.type[base + x] = EMPTY;
        this.mark(base + x);
        this.moved++;
      }
    }
  }

  /** Takes up to `n` particles out at random places: what drain cannot reach, plants and ledges, fades away. */
  fade(n: number): void {
    const size = this.type.length;
    for (let k = 0; k < n; k++) {
      const i = (this.rand(256) * 256 + this.rand(256)) % size;
      const c = this.type[i];
      if (c !== EMPTY && c !== WALL && c !== WOOD) {
        this.type[i] = EMPTY;
        this.mark(i);
        this.moved++;
      }
    }
  }

  /** Mirrors the rectangle from (x0, y0) to (x1, y1), inclusive, upside down: the hourglass flipped over. */
  flip(x0: number, y0: number, x1: number, y1: number): void {
    for (let y = y0, yy = y1; y < yy; y++, yy--) {
      for (let x = x0; x <= x1; x++) {
        const a = y * this.w + x;
        const b = yy * this.w + x;
        this.swapRaw(a, b);
      }
    }
    this.wakeAll();
  }

  /** Moves the particle at `from` to `to` as it is, keeping its tone. */
  move(from: number, to: number): void {
    this.type[to] = this.type[from];
    this.shade[to] = this.shade[from];
    this.life[to] = this.life[from];
    this.type[from] = EMPTY;
    this.stamp[to] = this.clock;
    this.mark(from);
    this.mark(to);
    this.moved++;
  }

  private swapRaw(a: number, b: number): void {
    const t = this.type[a];
    const s = this.shade[a];
    const l = this.life[a];
    this.type[a] = this.type[b];
    this.shade[a] = this.shade[b];
    this.life[a] = this.life[b];
    this.type[b] = t;
    this.shade[b] = s;
    this.life[b] = l;
  }

  private swap(a: number, b: number): void {
    this.swapRaw(a, b);
    this.stamp[a] = this.clock;
    this.stamp[b] = this.clock;
    this.mark(a);
    this.mark(b);
    this.moved++;
  }

  /** Whether a falling particle of material `m` can take the place of cell `j`. */
  private yields(m: number, j: number): boolean {
    const c = this.type[j];
    return c === EMPTY || (FLUID[c] === 1 && DENSITY[c] < DENSITY[m]);
  }

  /** One step of the world. */
  step(): void {
    this.clock = this.clock === 255 ? 1 : this.clock + 1;
    this.moved = 0;
    const w = this.w;
    const type = this.type;
    const stamp = this.stamp;
    const clock = this.clock;
    const h = this.h;
    const touched = this.touched;
    const active = this.active;
    // A row is stepped where it, or the row above or below it, changed last time, a column to each side further.
    const lo = this.lo;
    const hi = this.hi;
    const spanLo = this.spanLo;
    const spanHi = this.spanHi;
    for (let y = 0; y < h; y++) {
      let a = w;
      let b = -1;
      for (let d = -1; d <= 1; d++) {
        const r = y + d;
        if (r < 0 || r >= h || touched[r] === 0) continue;
        if (lo[r] < a) a = lo[r];
        if (hi[r] > b) b = hi[r];
      }
      active[y] = b >= 0 ? 1 : 0;
      if (b >= 0) {
        spanLo[y] = a > 0 ? a - 1 : 0;
        spanHi[y] = b < w - 1 ? b + 1 : w - 1;
      }
    }
    touched.fill(0);
    for (let y = h - 1; y >= 0; y--) {
      if (active[y] === 0) continue;
      const ltr = ((clock + y) & 1) === 0;
      const x0 = spanLo[y];
      const x1 = spanHi[y];
      for (let k = x0; k <= x1; k++) {
        const x = ltr ? k : x1 - (k - x0);
        const i = y * w + x;
        const t = type[i];
        if (t === EMPTY || t === WALL || t === WOOD || stamp[i] === clock) continue;
        switch (t) {
          case SAND:
            this.powder(i, x, y, t);
            break;
          case SEED:
            if (!this.powder(i, x, y, t)) this.sprout(i, y);
            break;
          case STONE:
            this.stone(i, y);
            break;
          case WATER:
          case OIL:
            this.liquid(i, x, y, t, 3);
            break;
          case LAVA:
            if (!this.lava(i, x, y)) {
              if (this.chance(400)) this.liquid(i, x, y, t, 1);
              else this.mark(i);
            }
            break;
          case FIRE:
            this.fire(i, x, y);
            break;
          case PLANT:
            this.plant(i, x, y);
            break;
          case STEAM:
            this.steam(i, x, y);
            break;
        }
      }
    }
  }

  /**
   * Falls from `i` into `below`, two cells at once through open air: on a bar that steps about ten times a second, a
   * grain then crosses the screen in under a second instead of drifting down.
   */
  private fall(i: number, below: number, y: number): void {
    const next = below + this.w;
    if (y < this.h - 2 && this.type[below] === EMPTY && this.type[next] === EMPTY) this.swap(i, next);
    else this.swap(i, below);
  }

  /** Sand and seeds: straight down, else slide down one side. Returns whether it moved. */
  private powder(i: number, x: number, y: number, t: number): boolean {
    if (y === this.h - 1) return false;
    const below = i + this.w;
    if (this.yields(t, below)) {
      this.fall(i, below, y);
      return true;
    }
    const d = this.rand(2) === 0 ? -1 : 1;
    for (let n = 0; n < 2; n++) {
      const dx = n === 0 ? d : -d;
      const nx = x + dx;
      if (nx < 0 || nx >= this.w) continue;
      if (this.yields(t, below + dx) && this.yields(t, i + dx)) {
        this.swap(i, below + dx);
        return true;
      }
    }
    return false;
  }

  /** Stone drops straight down and stacks into columns and ledges. */
  private stone(i: number, y: number): void {
    if (y === this.h - 1) return;
    const below = i + this.w;
    if (this.yields(STONE, below)) this.fall(i, below, y);
  }

  /**
   * A seed that came to rest on sand, stone or the floor becomes a sprout that grows a few cells up. One that lands on
   * a plant is lost in its leaves, so sowing over a meadow does not bury it.
   */
  private sprout(i: number, y: number): void {
    const below = y < this.h - 1 ? this.type[i + this.w] : STONE;
    if (below === EMPTY) return;
    if (below === PLANT) {
      this.type[i] = EMPTY;
      this.mark(i);
      this.moved++;
      return;
    }
    if (below !== SAND && below !== STONE) return;
    this.type[i] = PLANT;
    this.life[i] = 2 + this.rand(5);
    this.stamp[i] = this.clock;
    this.mark(i);
    this.moved++;
  }

  /** Water, oil and lava: down, else down a side, else along the surface, up to `spread` cells in one step. */
  private liquid(i: number, x: number, y: number, t: number, spread: number): boolean {
    const w = this.w;
    if (y < this.h - 1) {
      const below = i + w;
      if (this.yields(t, below)) {
        this.fall(i, below, y);
        return true;
      }
      const d = this.rand(2) === 0 ? -1 : 1;
      for (let n = 0; n < 2; n++) {
        const dx = n === 0 ? d : -d;
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        if (this.yields(t, below + dx) && this.type[i + dx] === EMPTY) {
          this.swap(i, below + dx);
          return true;
        }
      }
    }
    const d = this.rand(2) === 0 ? -1 : 1;
    for (let n = 0; n < 2; n++) {
      const dx = n === 0 ? d : -d;
      let to = -1;
      for (let s = 1; s <= spread; s++) {
        const nx = x + dx * s;
        if (nx < 0 || nx >= w || this.type[i + dx * s] !== EMPTY) break;
        to = i + dx * s;
        // Stop at the edge of a drop: the liquid falls there next step.
        if (y < this.h - 1 && this.type[to + w] === EMPTY) break;
      }
      if (to >= 0) {
        this.swap(i, to);
        return true;
      }
    }
    return false;
  }

  /** The four neighbours of cell `i` at (x, y), outside cells left out: -1. */
  private neighbour(i: number, x: number, y: number, n: number): number {
    switch (n) {
      case 0:
        return y > 0 ? i - this.w : -1;
      case 1:
        return y < this.h - 1 ? i + this.w : -1;
      case 2:
        return x > 0 ? i - 1 : -1;
      default:
        return x < this.w - 1 ? i + 1 : -1;
    }
  }

  /** Lava turns water into steam and itself into stone, and sets plants, seeds and oil on fire. Returns whether it reacted. */
  private lava(i: number, x: number, y: number): boolean {
    for (let n = 0; n < 4; n++) {
      const j = this.neighbour(i, x, y, n);
      if (j < 0) continue;
      const c = this.type[j];
      if (c === WATER) {
        this.put(j, STEAM);
        this.put(i, STONE);
        this.moved++;
        return true;
      }
      if ((c === PLANT || c === SEED || c === OIL) && this.chance(300)) {
        this.put(j, FIRE);
        this.moved++;
      }
    }
    // Now and then a spark leaps out of the surface.
    if (y > 0 && this.type[i - this.w] === EMPTY && this.chance(4)) {
      this.put(i - this.w, FIRE);
      this.life[i - this.w] = 3 + this.rand(5);
      this.moved++;
    }
    return false;
  }

  private fire(i: number, x: number, y: number): void {
    const w = this.w;
    const life = this.life[i];
    if (life >= SPARK) {
      // A spark from the pour: it falls until it lands on something, then burns there.
      if (y < this.h - 1 && this.type[i + w] === EMPTY) {
        this.swap(i, i + w);
        return;
      }
      this.life[i] = ROOTED + 6 + this.rand(10);
      this.mark(i);
      this.moved++;
      return;
    }
    for (let n = 0; n < 4; n++) {
      const j = this.neighbour(i, x, y, n);
      if (j < 0) continue;
      const c = this.type[j];
      if (c === WATER) {
        this.type[i] = EMPTY;
        this.mark(i);
        if (this.chance(500)) this.put(j, STEAM);
        this.moved++;
        return;
      }
      if ((c === PLANT && this.chance(250)) || (c === SEED && this.chance(250)) || (c === OIL && this.chance(250))) {
        this.put(j, FIRE);
        this.life[j] = ROOTED + 14 + this.rand(24);
        this.moved++;
      }
    }
    this.mark(i);
    this.moved++;
    const rooted = life >= ROOTED;
    if (rooted) {
      // Burning fuel reaches the corners too: fire jumps from stem to stem across a meadow.
      const nx = x + (this.rand(2) === 0 ? -1 : 1);
      const ny = y + (this.rand(2) === 0 ? -1 : 1);
      const j = ny * w + nx;
      if (nx >= 0 && nx < w && ny >= 0 && ny < this.h && this.type[j] === PLANT && this.chance(300)) {
        this.put(j, FIRE);
        this.life[j] = ROOTED + 14 + this.rand(24);
      }
    }
    if (life <= 1 || life === ROOTED) {
      // Burnt out: a wisp of steam now and then, otherwise just gone.
      if (this.chance(rooted ? 120 : 40)) this.put(i, STEAM);
      else this.type[i] = EMPTY;
      return;
    }
    this.life[i] = life - 1;
    if (rooted) {
      // Burning fuel stays where it is and throws flames up.
      if (y > 0 && this.chance(350)) {
        const dx = this.rand(3) - 1;
        const nx = x + dx;
        const j = i - w + dx;
        if (nx >= 0 && nx < w && this.type[j] === EMPTY) {
          this.put(j, FIRE);
          this.life[j] = 3 + this.rand(7);
        }
      }
      return;
    }
    // Flames lick upwards.
    if (y > 0 && this.chance(600)) {
      const dx = this.rand(3) - 1;
      const nx = x + dx;
      if (nx >= 0 && nx < w && this.type[i - w + dx] === EMPTY) this.swap(i, i - w + dx);
    }
  }

  private plant(i: number, x: number, y: number): void {
    const w = this.w;
    const grow = this.life[i];
    if (grow > 0) {
      this.mark(i);
      if (!this.chance(150)) return;
      const dx = this.rand(4) === 0 ? this.rand(3) - 1 : 0;
      const nx = x + dx;
      this.life[i] = 0;
      this.moved++;
      if (y === 0 || nx < 0 || nx >= w) return;
      const j = i - w + dx;
      const c = this.type[j];
      if (c === EMPTY || c === WATER) {
        this.put(j, PLANT);
        this.life[j] = grow - 1;
        // Now and then a stem forks into a side leaf.
        if (grow > 2 && this.chance(250)) {
          const side = x + (dx === 0 ? (this.rand(2) === 0 ? -1 : 1) : -dx);
          if (side >= 0 && side < w && this.type[i - w + (side - x)] === EMPTY) this.put(i - w + (side - x), PLANT);
        }
      }
      return;
    }
    // A plant drinks the water next to it and grows into it, slowly.
    if (this.chance(2)) {
      const j = this.neighbour(i, x, y, this.rand(4));
      if (j >= 0 && this.type[j] === WATER) {
        this.put(j, PLANT);
        this.moved++;
      }
    }
  }

  private steam(i: number, x: number, y: number): void {
    const w = this.w;
    const life = this.life[i];
    if (life <= 1 || (y === 0 && this.chance(20))) {
      // Steam cools: some of it rains back down as water.
      if (this.chance(250)) this.put(i, WATER);
      else this.type[i] = EMPTY;
      this.mark(i);
      this.moved++;
      return;
    }
    this.life[i] = life - 1;
    this.mark(i);
    if (!this.chance(600)) return;
    const dx = this.rand(3) - 1;
    const nx = x + dx;
    if (nx < 0 || nx >= w) return;
    if (y > 0) {
      const j = i - w + dx;
      const c = this.type[j];
      if (c === EMPTY || ((c === WATER || c === OIL) && this.chance(500))) {
        this.swap(i, j);
        return;
      }
    }
    if (this.type[i + dx] === EMPTY) this.swap(i, i + dx);
  }
}
