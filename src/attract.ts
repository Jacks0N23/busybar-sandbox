/**
 * Attract mode: when nobody touches the bar for a while, it paints by itself, scene after scene.
 *
 * Each scene is a list of moves of the emitter: what it pours, from which column to which, and for how many steps.
 * The world does the rest. Pure logic, tested on Node.
 */
import { EMPTY, FIRE, LAVA, OIL, SAND, SEED, STONE, WATER, type World } from "./sim.ts";

/** A move: pour `tool` while gliding from column `from` to `to` over `steps`. `null` waits. */
type Move = readonly [tool: number | null, from: number, to: number, steps: number];

export const SCENES: readonly { readonly name: string; readonly moves: readonly Move[] }[] = [
  {
    name: "Dunes",
    moves: [
      [SAND, 6, 30, 90],
      [SAND, 64, 44, 80],
      [SAND, 22, 52, 90],
      [SAND, 12, 4, 40],
      [null, 36, 36, 120],
    ],
  },
  {
    name: "Waterfall",
    moves: [
      [STONE, 24, 24, 40],
      [STONE, 25, 25, 40],
      [STONE, 50, 50, 50],
      [SAND, 0, 71, 120],
      [WATER, 6, 6, 160],
      [WATER, 66, 66, 120],
      [null, 36, 36, 100],
    ],
  },
  {
    name: "Forest fire",
    moves: [
      [SAND, 0, 71, 110],
      [WATER, 36, 36, 30],
      [SEED, 3, 69, 160],
      [null, 69, 69, 140],
      [FIRE, 14, 58, 24],
      [null, 58, 58, 260],
      [SEED, 69, 3, 160],
      [null, 3, 3, 160],
    ],
  },
  {
    name: "Volcano",
    moves: [
      [SAND, 26, 46, 120],
      [SEED, 4, 16, 50],
      [SEED, 56, 68, 50],
      [null, 36, 36, 90],
      [LAVA, 36, 36, 140],
      [WATER, 66, 60, 110],
      [null, 36, 36, 160],
    ],
  },
  {
    name: "Oil slick",
    moves: [
      [STONE, 12, 12, 50],
      [STONE, 60, 60, 50],
      [WATER, 14, 58, 140],
      [OIL, 20, 52, 90],
      [null, 36, 36, 40],
      [FIRE, 36, 36, 4],
      [null, 36, 36, 220],
    ],
  },
];

/** The forest scene, and the move it waits for the seeds to grow before the fire. */
export const FOREST = 2;
export const FOREST_GROW = 3;

/**
 * Fills the world with a ready landscape, so the app opens on a picture rather than a black screen: rolling dunes, a
 * pond in the lowest valley, and seeds along the top that sprout at once.
 */
export function landscape(world: World, phase: number): void {
  const w = world.w;
  const h = world.h;
  for (let x = 0; x < w; x++) {
    const top = h - Math.round(4 + 2 * Math.sin(x / 7 + phase) + 1.5 * Math.sin(x / 3.1 + phase * 2));
    for (let y = top; y < h; y++) world.set(x, y, SAND);
    if ((x & 1) === (phase & 1) && top > 1) world.set(x, top - 1, SEED);
  }
  for (let y = h - 3; y < h; y++) for (let x = 0; x < w; x++) if (world.at(x, y) === EMPTY) world.set(x, y, WATER);
}

export class Director {
  scene = 0;
  private move = -1;
  private t = 0;
  /** Where the emitter is, and what it pours right now: `EMPTY` while it only moves. */
  x = 36;
  tool = EMPTY;

  /** `move` above 0 starts the scene partway, over the world as it is, without draining it first. */
  constructor(scene = 0, move = -1) {
    this.scene = scene % SCENES.length;
    this.move = move;
  }

  /** Starts with the world as it is: the first thing a scene does is let the old one drain away. */
  step(world: World): void {
    const moves = SCENES[this.scene].moves;
    if (this.move < 0) {
      // Drain until the world is empty, then begin.
      this.tool = EMPTY;
      world.drain();
      // What the drain cannot reach, plants and ledges left in the air, fades away; the last of it is cleared.
      if (this.t > 30) world.fade(40);
      if (this.t === 150) world.clear();
      if ((this.t % 8 === 0 && world.count() === 0) || this.t >= 150) {
        this.move = 0;
        this.t = 0;
      } else this.t++;
      return;
    }
    const [tool, from, to, steps] = moves[this.move];
    this.x = Math.round(from + ((to - from) * this.t) / steps);
    if (tool !== null) {
      this.tool = tool;
      world.pour(this.x, tool);
    } else this.tool = EMPTY;
    this.t++;
    if (this.t >= steps) {
      this.t = 0;
      this.move++;
      if (this.move >= moves.length) {
        this.move = -1;
        this.scene = (this.scene + 1) % SCENES.length;
      }
    }
  }

  /** Whether the scene is draining the old one away. */
  get draining(): boolean {
    return this.move < 0;
  }
}
