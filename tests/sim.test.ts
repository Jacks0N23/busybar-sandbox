import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY, FIRE, LAVA, OIL, PLANT, SAND, SEED, SPARK, STEAM, STONE, WATER, World } from "../src/sim.ts";
import { Director, SCENES } from "../src/attract.ts";
import { Hourglass } from "../src/hourglass.ts";
import { double, Painter, xpm } from "../src/render.ts";
import { localMinutes, offsetOf, skyAt, theme } from "../src/sky.ts";

function run(world: World, steps: number): void {
  for (let i = 0; i < steps; i++) world.step();
}

function countOf(world: World, t: number): number {
  let n = 0;
  for (let i = 0; i < world.type.length; i++) if (world.type[i] === t) n++;
  return n;
}

test("sand falls to the floor and stays the same amount", () => {
  const w = new World(8, 8);
  w.set(3, 0, SAND);
  run(w, 20);
  assert.equal(w.at(3, 7), SAND);
  assert.equal(w.count(), 1);
});

test("sand piles into a slope instead of a column", () => {
  const w = new World(21, 10);
  for (let i = 0; i < 300; i++) {
    w.pour(10, SAND);
    w.step();
  }
  run(w, 50);
  // Nothing hangs in the air: every grain rests on the floor or on another grain.
  for (let y = 0; y < 9; y++) for (let x = 0; x < 21; x++) if (w.at(x, y) === SAND) assert.notEqual(w.at(x, y + 1), EMPTY);
  // The pile is wider than it is tall.
  let left = 21;
  let right = -1;
  for (let x = 0; x < 21; x++)
    if (w.at(x, 9) === SAND) {
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  assert.ok(right - left >= 8, `pile ${left}..${right}`);
});

test("water levels out", () => {
  const w = new World(20, 6);
  for (let y = 0; y < 6; y++) w.set(2, y, WATER);
  run(w, 200);
  assert.equal(countOf(w, WATER), 6);
  // Six cells of water on a floor 20 wide: one flat layer, nothing stacked.
  for (let x = 0; x < 20; x++) assert.notEqual(w.at(x, 4), WATER);
});

test("sand sinks through water", () => {
  const w = new World(3, 6);
  for (let y = 2; y < 6; y++) for (let x = 0; x < 3; x++) w.set(x, y, WATER);
  w.set(1, 0, SAND);
  run(w, 30);
  assert.equal(w.at(1, 5), SAND);
  assert.equal(countOf(w, WATER), 12);
});

test("oil floats on water", () => {
  const w = new World(4, 6);
  for (let x = 0; x < 4; x++) w.set(x, 5, OIL);
  for (let x = 0; x < 4; x++) w.set(x, 1, WATER);
  run(w, 60);
  for (let x = 0; x < 4; x++) {
    assert.equal(w.at(x, 5), WATER);
    assert.equal(w.at(x, 4), OIL);
  }
});

test("lava meets water: stone and steam", () => {
  const w = new World(6, 4);
  for (let x = 0; x < 6; x++) w.set(x, 3, WATER);
  w.set(2, 2, LAVA);
  run(w, 3);
  assert.equal(countOf(w, LAVA), 0);
  assert.ok(countOf(w, STONE) === 1);
  assert.ok(countOf(w, STEAM) >= 1 || countOf(w, WATER) < 6);
});

test("fire burns a plant down and dies out", () => {
  const w = new World(10, 6);
  for (let x = 1; x < 9; x++) w.set(x, 5, PLANT);
  w.set(1, 4, FIRE);
  w.life[4 * 10 + 1] = SPARK;
  run(w, 600);
  assert.equal(countOf(w, PLANT), 0);
  assert.equal(countOf(w, FIRE), 0);
});

test("a spark falls and lands before it burns", () => {
  const w = new World(5, 8);
  w.set(2, 0, FIRE);
  w.life[2] = SPARK + 5;
  run(w, 4);
  assert.equal(w.at(2, 0), EMPTY);
});

test("a seed lands and grows up", () => {
  const w = new World(5, 10);
  w.set(2, 0, SEED);
  run(w, 400);
  assert.equal(countOf(w, SEED), 0);
  assert.ok(countOf(w, PLANT) >= 2, `plants ${countOf(w, PLANT)}`);
  assert.equal(w.at(2, 9), PLANT);
});

test("steam rises", () => {
  const w = new World(3, 10);
  w.set(1, 9, STEAM);
  w.life[9 * 3 + 1] = 200;
  run(w, 40);
  let y = 9;
  for (let r = 0; r < 10; r++) for (let x = 0; x < 3; x++) if (w.at(x, r) === STEAM) y = Math.min(y, r);
  assert.ok(y < 5, `steam at row ${y}`);
});

test("the eraser digs from the top and drain empties the world", () => {
  const w = new World(5, 5);
  for (let x = 0; x < 5; x++) w.set(x, 4, STONE);
  w.set(2, 3, SAND);
  w.pour(2, EMPTY);
  assert.equal(w.at(2, 3), EMPTY);
  assert.equal(w.at(2, 4), STONE);
  for (let i = 0; i < 10; i++) {
    w.drain();
    w.step();
  }
  assert.equal(w.count(), 0);
});

test("a settled world stops stepping", () => {
  const w = new World(10, 5);
  for (let x = 0; x < 10; x++) w.set(x, 4, SAND);
  run(w, 5);
  w.step();
  assert.equal(w.moved, 0);
});

test("attract mode cycles through its scenes and keeps the world bounded", () => {
  const w = new World(72, 16, 3);
  const d = new Director(0);
  const seen = new Set<number>();
  for (let i = 0; i < 12000; i++) {
    d.step(w);
    w.step();
    seen.add(d.scene);
    assert.ok(d.x >= 0 && d.x < 72);
  }
  assert.equal(seen.size, SCENES.length);
});

test("the hourglass lets its sand through in the time set", () => {
  const g = new Hourglass(1);
  const grains = g.world.count();
  assert.ok(grains > 20);
  g.start(0);
  for (let t = 0; t <= 30_000; t += 100) g.step(t);
  assert.equal(g.state, "running");
  assert.ok(g.left(30_000) === 30_000);
  for (let t = 30_000; t <= 66_000; t += 100) g.step(t);
  assert.equal(g.state, "done");
  // No grain lost or made on the way.
  let sand = 0;
  for (let i = 0; i < g.world.type.length; i++) if (g.world.type[i] === SAND) sand++;
  assert.equal(sand, 35);
  g.flip(70_000);
  assert.equal(g.state, "running");
});

test("the hourglass pauses", () => {
  const g = new Hourglass(2);
  g.start(0);
  g.step(10_000);
  g.pause(10_000);
  assert.equal(g.left(50_000), 110_000);
  g.start(50_000);
  assert.equal(g.left(60_000), 100_000);
});

test("the image is valid XPM2 with every pixel in the palette", () => {
  const w = new World(72, 16, 5);
  for (let i = 0; i < 200; i++) {
    w.pour(10, SAND);
    w.pour(30, WATER);
    w.pour(50, LAVA);
    w.pour(60, FIRE);
    w.step();
  }
  const lines = xpm(w, 7, 36, SAND).split("\n");
  assert.equal(lines[0], "! XPM2");
  const [width, height, colors] = lines[1].split(" ").map(Number);
  assert.equal(width, 72);
  assert.equal(height, 16);
  assert.ok(colors <= 32);
  const keys = new Set(lines.slice(2, 2 + colors).map((l) => l[0]));
  const rows = lines.slice(2 + colors);
  assert.equal(rows.length, 16);
  for (const row of rows) {
    assert.equal(row.length, 72);
    for (const ch of row) assert.ok(keys.has(ch), `unknown pixel ${ch}`);
  }
});

test("the painter redraws the same picture as a fresh render", () => {
  const w = new World(72, 16, 9);
  const p = new Painter(w);
  for (let i = 0; i < 100; i++) {
    w.pour(20, SAND);
    w.pour(40, WATER);
    w.step();
    p.paint(i, 5, SAND);
  }
  // Frame 101 is odd: animated rows are not redrawn, so compare on an even frame.
  assert.equal(p.paint(102, 5, SAND), xpm(w, 102, 5, SAND));
});

test("between scenes the old world is gone, plants in the air included", () => {
  const w = new World(72, 16, 4);
  for (let x = 0; x < 72; x += 3) w.set(x, 5, PLANT);
  const d = new Director(1);
  let steps = 0;
  while (d.draining && steps < 400) {
    d.step(w);
    w.step();
    steps++;
  }
  assert.equal(countOf(w, PLANT), 0);
  assert.ok(steps <= 152, `drained in ${steps} steps`);
});

test("the sky and the doubled picture are valid XPM2 of the right size", () => {
  const check = (image: string, w: number, h: number) => {
    const lines = image.split("\n");
    const [width, height, colors] = lines[1].split(" ").map(Number);
    assert.equal(width, w);
    assert.equal(height, h);
    assert.ok(colors <= 32);
    const keys = new Set(lines.slice(2, 2 + colors).map((l) => l[0]));
    const rows = lines.slice(2 + colors);
    assert.equal(rows.length, h);
    for (const row of rows) {
      assert.equal(row.length, w);
      for (const ch of row) assert.ok(keys.has(ch), `unknown pixel ${ch}`);
    }
  };
  for (const name of ["day", "sunset", "night"] as const) check(theme(name).image, 72, 16);
  const w = new World(72, 16, 2);
  for (let i = 0; i < 50; i++) {
    w.pour(30, SAND);
    w.step();
  }
  const once = xpm(w, 3);
  check(double(once), 144, 32);
  // The wide rows are each row twice over, every pixel twice.
  const narrow = once.split("\n").slice(-16);
  const wide = double(once).split("\n").slice(-32);
  assert.equal(wide[0], narrow[0].replace(/./g, "$&$&"));
  assert.equal(wide[1], wide[0]);
});

test("the sky follows the local time of day", () => {
  assert.equal(skyAt(3 * 60), "night");
  assert.equal(skyAt(6 * 60), "sunset");
  assert.equal(skyAt(12 * 60), "day");
  assert.equal(skyAt(19 * 60), "sunset");
  assert.equal(skyAt(22 * 60), "night");
  assert.equal(offsetOf("2025-10-02T14:30:45+04:00"), 240);
  assert.equal(offsetOf("2025-10-02T14:30:45-0330"), -210);
  assert.equal(offsetOf("2025-10-02T14:30:45Z"), 0);
  assert.equal(offsetOf("2025-10-02T14:30:45"), null);
  // 2026-12-07 23:30 UTC is 01:30 the next day at +02:00, and 18:30 the same day at -05:00.
  const ms = Date.UTC(2026, 11, 7, 23, 30);
  assert.equal(localMinutes(ms, 120), 90);
  assert.equal(localMinutes(ms, -300), 18 * 60 + 30);
});

test("a sky's colors replace tones without changing the pixels", () => {
  const w = new World(72, 16, 6);
  for (let i = 0; i < 80; i++) {
    w.pour(20, WATER);
    w.pour(50, STEAM);
    w.step();
  }
  const night = new Painter(w).paint(4);
  const p = new Painter(w);
  const day = theme("day");
  p.colors(day.tones, day.cursor);
  const lit = p.paint(4);
  const rows = (s: string) => s.split("\n").slice(-16).join("\n");
  assert.equal(rows(lit), rows(night));
  assert.notEqual(lit, night);
});
