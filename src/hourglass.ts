/**
 * The hourglass: a small world of its own, 15×16, with a glass outline and a one-grain neck.
 *
 * The sand cannot run through the neck by itself: a closed gate sits in it. Instead the clock lets grains through one
 * at a time, so the last grain drops just as the time runs out, and the sand above caves in and the pile below grows
 * the way it would in a real one. Pure logic, tested on Node.
 */
import { EMPTY, SAND, WALL, WOOD, World } from "./sim.ts";

export const GLASS_W = 15;
export const GLASS_H = 16;
const MID = 7;
/** Inner width of each row of glass, top to bottom: the caps are wood, the neck is two cells high. */
const INNER = [0, 13, 11, 9, 7, 5, 3, 1, 1, 3, 5, 7, 9, 11, 13, 0];
const NECK_TOP = 7;
const NECK_BOTTOM = 8;

export type GlassState = "setup" | "running" | "paused" | "done";

export class Hourglass {
  readonly world = new World(GLASS_W, GLASS_H, 7);
  state: GlassState = "setup";
  minutes: number;
  /** Time run so far, in ms, not counting pauses; and when the current run started. */
  private elapsed = 0;
  private since = 0;
  /** Grains in the top chamber when the run started, and how many the clock has let through. */
  private total = 0;
  private dropped = 0;

  constructor(minutes: number) {
    this.minutes = minutes;
    this.fill();
  }

  /** The glass, the caps, and the top chamber full of sand. */
  fill(): void {
    const w = this.world;
    w.clear();
    this.outline();
    for (let y = 2; y < NECK_TOP; y++) {
      const half = (INNER[y] - 1) >> 1;
      for (let x = MID - half; x <= MID + half; x++) w.set(x, y, SAND);
    }
    this.state = "setup";
    this.elapsed = 0;
    this.dropped = 0;
  }

  private outline(): void {
    const w = this.world;
    for (let y = 0; y < GLASS_H; y++) {
      const inner = INNER[y];
      if (inner === 0) {
        for (let x = 0; x < GLASS_W; x++) w.set(x, y, WOOD);
        continue;
      }
      const half = (inner - 1) >> 1;
      for (let x = 0; x < GLASS_W; x++) {
        if (x < MID - half || x > MID + half) {
          // Only the cell right next to the inside is glass; the rest stays clear.
          if (x === MID - half - 1 || x === MID + half + 1) w.set(x, y, WALL);
          else if (w.at(x, y) !== EMPTY) w.type[y * GLASS_W + x] = EMPTY;
        }
      }
    }
    // The gate in the neck: glass, so it looks like the narrow waist.
    w.set(MID, NECK_TOP, WALL);
  }

  /** Grains in the top chamber. */
  private topGrains(): number {
    let n = 0;
    const w = this.world;
    for (let y = 1; y < NECK_TOP; y++) for (let x = 0; x < GLASS_W; x++) if (w.type[y * GLASS_W + x] === SAND) n++;
    return n;
  }

  start(now: number): void {
    if (this.state === "running") return;
    if (this.state === "setup" || this.state === "done") {
      this.elapsed = 0;
      this.dropped = 0;
      this.total = this.topGrains();
    }
    this.since = now;
    this.state = "running";
  }

  pause(now: number): void {
    if (this.state !== "running") return;
    this.elapsed += now - this.since;
    this.state = "paused";
  }

  /** Turns the glass over: the sand that ran down is on top again, and a new run of the same length starts. */
  flip(now: number): void {
    const w = this.world;
    w.flip(0, 0, GLASS_W - 1, GLASS_H - 1);
    // The mirror moved the gate to the lower neck cell; put it back up.
    w.type[NECK_BOTTOM * GLASS_W + MID] = EMPTY;
    w.type[NECK_TOP * GLASS_W + MID] = WALL;
    this.state = "setup";
    this.start(now);
  }

  durationMs(): number {
    return this.minutes * 60_000;
  }

  /** Ms run so far. */
  run(now: number): number {
    const ms = this.elapsed + (this.state === "running" ? now - this.since : 0);
    return Math.min(ms, this.durationMs());
  }

  /** Ms left, rounded up to whole seconds by the caller. */
  left(now: number): number {
    if (this.state === "setup") return this.durationMs();
    return this.durationMs() - this.run(now);
  }

  /** Lets through the grains that are due by `now`, then steps the sand. */
  step(now: number): void {
    if (this.state === "running") {
      const due = this.total === 0 ? 0 : Math.floor((this.run(now) / this.durationMs()) * this.total);
      // At most a couple per step, so a jump of the clock pours instead of teleporting a heap.
      for (let k = 0; k < 2 && this.dropped < due; k++) {
        if (!this.drop()) break;
        this.dropped++;
      }
      if (this.run(now) >= this.durationMs() && this.topGrains() === 0) this.state = "done";
      else if (this.run(now) >= this.durationMs() && this.dropped >= due) {
        // Grains still caught on the walls: let them through too.
        if (this.drop()) this.dropped++;
      }
    }
    this.world.step();
  }

  /** Takes the lowest grain of the top chamber, nearest the middle, and lets it out under the neck. */
  private drop(): boolean {
    const w = this.world;
    const out = NECK_BOTTOM * GLASS_W + MID;
    if (w.type[out] !== EMPTY) return false;
    for (let y = NECK_TOP - 1; y >= 1; y--) {
      for (let d = 0; d <= MID; d++) {
        for (const x of d === 0 ? [MID] : [MID - d, MID + d]) {
          const i = y * GLASS_W + x;
          if (w.type[i] === SAND) {
            w.move(i, out);
            return true;
          }
        }
      }
    }
    return false;
  }
}
