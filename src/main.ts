/**
 * Sandbox: falling sand on your desk.
 *
 * Front display: the world, 72×16 cells, one pixel each. The wheel moves the emitter along the top, holding Start pours,
 * OK picks the next material. Left alone, it paints landscapes by itself. A long OK turns it into an hourglass that runs
 * for the minutes you set. Back display: what is poured, how many grains there are, the hourglass's time left, and a
 * small gray picture of the world.
 */
import { APP, readSettings, readTimestamp, Screen, type Element } from "./bar.ts";
import { Director, FOREST, FOREST_GROW, landscape, SCENES } from "./attract.ts";
import { Hourglass } from "./hourglass.ts";
import { double, Painter, swatch } from "./render.ts";
import { LABEL_RIGHT, localMinutes, offsetOf, skyAt, theme, type SkyName, type Theme } from "./sky.ts";
import { EMPTY, FIRE, LAVA, OIL, SAND, SEED, STONE, WATER, World } from "./sim.ts";

/** One step of the world, in ms: the frame rate the bar aims for. */
const TICK_MS = 60;
/** With no input for this long, the bar starts painting by itself. */
const IDLE_MS = 20_000;
/** The material's name stays on screen this long after OK. */
const LABEL_MS = 1500;
/** The back display is redrawn this often; its picture of the world at most every second time. */
const BACK_MS = 1000;
const MINUTES_KEY = "minutes";
/** The sky shown last: the app opens with it, instead of a flash of night before the settings are read. */
const SKY_KEY = "sky";
/** The settings are read again this often, so a sky chosen on the web page shows up without a restart. */
const SETTINGS_MS = 10_000;
/** The bar's time zone is asked again this often: a change of daylight saving time is picked up within the hour. */
const ZONE_MS = 30 * 60_000;
/** A clock before this year has not been set: the bar starts from an old date until it learns the time. */
const FIRST_YEAR = 2025;

/** What OK steps through: a material, the eraser, and the drain that lets everything fall out. */
const DRAIN = 254;
const TOOLS: readonly { readonly name: string; readonly tool: number }[] = [
  { name: "Sand", tool: SAND },
  { name: "Water", tool: WATER },
  { name: "Seeds", tool: SEED },
  { name: "Fire", tool: FIRE },
  { name: "Lava", tool: LAVA },
  { name: "Oil", tool: OIL },
  { name: "Stone", tool: STONE },
  { name: "Eraser", tool: EMPTY },
  { name: "Drain", tool: DRAIN },
];

/** Text on the back display, which is gray whatever the sky. */
const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF99";
/** A text element with nothing to say: every state keeps the same ids, so switching is one request. */
const BLANK = " ";

/** The sky behind everything: one element for the current sky, the same object every frame, so it is sent once. */
let skyEl: Element | null = null;
function skyElement(t: Theme): Element {
  if (skyEl === null || skyEl.data !== t.image) skyEl = { id: "f_sky", type: "xpmbitmap", data: t.image, x: 0, y: 0, align: "top_left", z_index: 0 };
  return skyEl;
}

/** A color as "#RRGGBB" with a two-digit hex alpha. */
function withAlpha(color: string, alpha: string): string {
  return color.slice(0, 7) + alpha;
}

/** Ms a label takes to fade in, and to fade out at the end of its time. */
const FADE_IN_MS = 200;
const FADE_OUT_MS = 400;

/** A two-digit hex alpha for a label shown from `start` to `end`, at `now`: it fades in and out instead of blinking. */
function labelAlpha(now: number, start: number, end: number): string {
  const k = Math.max(0, Math.min(1, (now - start) / FADE_IN_MS, (end - now) / FADE_OUT_MS));
  const a = Math.round(k * 255);
  return a < 16 ? `0${a.toString(16)}` : a.toString(16);
}

/** An outline in the color of the sky behind a label: unseen against the sky, it lifts the text off sand and plants. */
function outline(text: string, x: number, y: number, align: string, color: string, alpha = "FF"): Element[] {
  const out: Element[] = [];
  for (let k = 0; k < 4; k++) {
    const dx = k === 0 ? -1 : k === 1 ? 1 : 0;
    const dy = k === 2 ? -1 : k === 3 ? 1 : 0;
    out.push({ id: `f_o${k}`, type: "text", text, font: "small", color: withAlpha(color, alpha), x: x + dx, y: y + dy, align, z_index: 2 });
  }
  return out;
}

function report(err: unknown): void {
  console.error(`${APP}: ${String((err as Error)?.message ?? err)}`);
}

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "4:05", or "1:02:03" from an hour up. */
function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

function lastSky(): SkyName {
  const s = localStorage.getItem(SKY_KEY);
  return s === "day" || s === "sunset" ? s : "night";
}

function readMinutes(): number {
  const n = Number(localStorage.getItem(MINUTES_KEY));
  return n >= 1 && n <= 90 ? Math.floor(n) : 5;
}

/** The next hourglass length up or down the wheel: by the minute to 10, then by 5. */
function nextMinutes(m: number, delta: number): number {
  const step = delta > 0 ? (m >= 10 ? 5 : 1) : m > 10 ? 5 : 1;
  return Math.max(1, Math.min(90, m + delta * step));
}

class App {
  private readonly screen = new Screen(report);
  private readonly world = new World(72, 16, (Date.now() & 0xffff) + 1);
  private director: Director | null = new Director(FOREST, FOREST_GROW);
  private readonly painter = new Painter(this.world);
  private glass: Hourglass | null = null;
  private glassPainter: Painter | null = null;
  private minutes = readMinutes();

  /** The sky: "auto" follows the bar's local time; the bar's offset from UTC in minutes, once known. */
  private skySetting = "auto";
  private zone: number | null = null;
  private zoneAt = 0;
  private theme: Theme = theme(lastSky());
  private readonly checker = setInterval(() => void this.check().catch(report), SETTINGS_MS);

  private mode: "sandbox" | "hourglass" = "sandbox";
  private toolIndex = 0;
  private x = 36;
  private pouring = false;
  private lastInput = Date.now();
  private labelUntil = 0;
  private lastWheel = 0;

  private frame = 0;
  private backAt = 0;
  private backPic = "";
  /** The front image last made, the source of the back display's picture. */
  private lastFront = "";
  private picAt = 0;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly unbind = listen("input", (event) => this.onInput(event));

  /** Step timing, logged now and then to keep an eye on the bar's speed. */
  private work = 0;
  private simMs = 0;
  private steps = 0;
  private statsAt = Date.now();

  start(): void {
    console.log(`${APP}: started`);
    this.painter.colors(this.theme.tones, this.theme.cursor);
    landscape(this.world, Date.now() % 7);
    this.tick();
    void this.check().catch(report);
  }

  /** Reads the sky setting, and now and then the bar's time zone, then puts up the sky they call for. */
  private async check(): Promise<void> {
    if (this.stopped) return;
    const values = await readSettings();
    if (values !== null && typeof values.sky === "string") this.skySetting = values.sky;
    const now = Date.now();
    if (this.skySetting === "auto" && (this.zone === null || now >= this.zoneAt)) {
      const stamp = await readTimestamp();
      const zone = stamp === null ? null : offsetOf(stamp);
      if (zone !== null) {
        this.zone = zone;
        this.zoneAt = now + ZONE_MS;
      }
    }
    if (!this.stopped) this.useSky(this.skyNow(Date.now()));
  }

  private skyNow(now: number): SkyName {
    const s = this.skySetting;
    if (s === "day" || s === "sunset" || s === "night") return s;
    // Before the bar knows the time, or its time zone, it is night.
    if (this.zone === null || new Date(now).getUTCFullYear() < FIRST_YEAR) return "night";
    return skyAt(localMinutes(now, this.zone));
  }

  private useSky(name: SkyName): void {
    if (name === this.theme.name) return;
    this.theme = theme(name);
    localStorage.setItem(SKY_KEY, name);
    console.log(`${APP}: ${name} sky`);
    this.painter.colors(this.theme.tones, this.theme.cursor);
    this.glassPainter?.colors(this.theme.tones, this.theme.cursor);
  }

  private tick(): void {
    if (this.stopped) return;
    const t0 = Date.now();
    try {
      this.update(t0);
      const t1 = Date.now();
      this.simMs += t1 - t0;
      this.draw(t0);
    } catch (err) {
      report(err);
    }
    const spent = Date.now() - t0;
    this.work += spent;
    this.steps++;
    if (this.steps >= 600) {
      console.log(`${APP}: ${this.steps} steps, ${Math.round(this.work / this.steps)} ms each (sim ${Math.round(this.simMs / this.steps)}), ${this.screen.frames} frames (${Math.round(this.screen.waited / Math.max(1, this.screen.frames))} ms each) in ${Math.round((t0 - this.statsAt) / 1000)} s`);
      this.work = 0;
      this.simMs = 0;
      this.steps = 0;
      this.screen.frames = 0;
      this.screen.waited = 0;
      this.statsAt = t0;
    }
    this.timer = setTimeout(() => this.tick(), Math.max(10, TICK_MS - spent));
  }

  private update(now: number): void {
    this.frame++;
    if (this.mode === "hourglass") {
      this.glass?.step(now);
      return;
    }
    if (this.director === null && now - this.lastInput >= IDLE_MS) {
      this.director = new Director(Math.floor(now / 1000) % SCENES.length);
      this.pouring = false;
    }
    if (this.director !== null) {
      this.director.step(this.world);
      this.x = this.director.x;
    } else if (this.pouring) {
      const tool = TOOLS[this.toolIndex].tool;
      if (tool === DRAIN) this.world.drain();
      else this.world.pour(this.x, tool);
    }
    this.world.step();
  }

  // ---- Drawing ----

  private draw(now: number): void {
    if (this.screen.busy) return;
    const elements = this.mode === "hourglass" ? this.glassFront(now) : this.sandFront(now);
    if (now >= this.backAt) {
      this.backAt = now + BACK_MS;
      this.back(now, elements);
    } else {
      // The back elements as last drawn: unchanged, so they are not sent again.
      this.back(now, elements, true);
    }
    this.screen.show(elements);
  }

  private cursorTone(): number {
    if (this.director !== null) return this.director.tool;
    const tool = TOOLS[this.toolIndex].tool;
    // The emitter shows the material it pours, blinking white while idle so it can be found.
    if (tool === DRAIN || tool === EMPTY) return (this.frame >> 3) & 1 ? EMPTY : STONE;
    if (this.pouring) return tool;
    return (this.frame >> 3) & 1 ? EMPTY : tool;
  }

  private sandFront(now: number): Element[] {
    const tool = TOOLS[this.toolIndex];
    const text = now < this.labelUntil ? tool.name : BLANK;
    const alpha = labelAlpha(now, this.labelUntil - LABEL_MS, this.labelUntil);
    const th = this.theme;
    // The name and a swatch of the material at the top, where the world is usually empty, on the side away from the
    // emitter; on the right it stops short of the sun or the moon.
    const right = this.x < 36;
    const x = right ? LABEL_RIGHT - 7 : 9;
    const align = right ? "top_right" : "top_left";
    return [
      skyElement(th),
      { id: "f_sim", type: "xpmbitmap", data: (this.lastFront = this.painter.paint(this.frame, this.x, this.cursorTone())), x: 0, y: 0, align: "top_left", z_index: 1 },
      ...outline(text, x, 1, align, th.outline, alpha),
      { id: "f_text", type: "text", text, font: "small", color: withAlpha(th.text, alpha), x, y: 1, align, z_index: 3 },
      { id: "f_sw", type: "xpmbitmap", data: this.swatchOf(tool.tool), x: right ? LABEL_RIGHT - 5 : 2, y: 3, align: "top_left", z_index: 3, opacity: Math.round((parseInt(alpha, 16) * 100) / 255) },
      { id: "f_hint", type: "text", text: BLANK, font: "small", color: th.dim, x: 46, y: 12, align: "center", z_index: 3 },
    ];
  }

  /** Swatches made once per material and kept: the same string every frame, so an unchanged one is not sent again. */
  private swatchOf(tool: number): string {
    let s = this.swatches[tool];
    if (s === undefined) this.swatches[tool] = s = swatch(tool === DRAIN ? -1 : tool);
    return s;
  }
  private readonly swatches: Record<number, string> = {};

  private glassFront(now: number): Element[] {
    const g = this.glass!;
    const th = this.theme;
    const text = withAlpha(th.text, "FF");
    const accent = withAlpha(th.accent, "FF");
    let main: string;
    let hint: string;
    let color = text;
    switch (g.state) {
      case "setup":
        main = `${g.minutes} min`;
        hint = "Start to run";
        break;
      case "running":
        main = clock(g.left(now));
        hint = BLANK;
        color = accent;
        break;
      case "paused":
        main = clock(g.left(now));
        hint = "Paused";
        color = (this.frame >> 4) & 1 ? text : th.dim;
        break;
      default:
        main = "Done";
        hint = "Start to flip";
        color = (this.frame >> 3) & 1 ? accent : text;
    }
    const centered = hint === BLANK;
    return [
      skyElement(th),
      { id: "f_sim", type: "xpmbitmap", data: (this.lastFront = this.glassPainter!.paint(this.frame)), x: 3, y: 0, align: "top_left", z_index: 1 },
      ...outline(BLANK, 2, 1, "top_left", th.outline),
      { id: "f_sw", type: "xpmbitmap", data: this.swatchOf(SAND), x: 2, y: 3, align: "top_left", z_index: 3, opacity: 0 },
      { id: "f_text", type: "text", text: main, font: centered ? "large" : "bold", color, x: 44, y: centered ? 8 : 5, align: "center", z_index: 3 },
      { id: "f_hint", type: "text", text: hint, font: "small", color: th.dim, x: 44, y: 12, align: "center", z_index: 3 },
    ];
  }

  /** The back display: what the front is doing, for the people around, and a small gray picture of it. */
  private back(now: number, out: Element[], keep = false): void {
    if (keep) {
      if (this.lastBack.length > 0) for (const e of this.lastBack) out.push(e);
      return;
    }
    const b = (e: Record<string, unknown> & { id: string; type: string }): Element => ({ ...e, display: "back" });
    let title: string;
    let caption: string;
    let pic = this.backPic;
    if (this.mode === "hourglass") {
      const g = this.glass!;
      title = g.state === "setup" ? `${g.minutes} min` : g.state === "done" ? "Done" : clock(g.left(now));
      caption = g.state === "running" ? `HOURGLASS OF ${g.minutes} MIN` : g.state === "paused" ? "PAUSED" : g.state === "done" ? "TIME IS UP" : "HOURGLASS";
      if (now >= this.picAt) {
        pic = double(this.lastFront);
        this.picAt = now + 2 * BACK_MS;
      }
    } else {
      const auto = this.director !== null;
      title = auto ? SCENES[this.director!.scene].name : TOOLS[this.toolIndex].name;
      caption = `${this.world.count()} GRAINS${auto ? " - AUTO" : ""}`;
      if (now >= this.picAt) {
        pic = double(this.lastFront);
        this.picAt = now + 2 * BACK_MS;
      }
    }
    this.backPic = pic;
    const glass = this.mode === "hourglass";
    this.lastBack = [
      b({ id: "b_title", type: "text", text: title, font: "large", color: WHITE, x: glass ? 52 : 4, y: glass ? 22 : 4, align: "top_left" }),
      b({ id: "b_caption", type: "text", text: caption, font: "small", color: DIM, x: glass ? 52 : 4, y: glass ? 42 : 66, align: "top_left" }),
      b({ id: "b_pic", type: "xpmbitmap", data: pic, x: glass ? 10 : 2, y: glass ? 24 : 24, align: "top_left" }),
    ];
    for (const e of this.lastBack) out.push(e);
  }
  private lastBack: Element[] = [];

  // ---- Input ----

  private onInput(event: BusyInputEvent): void {
    if (this.stopped) return;
    const now = Date.now();
    this.lastInput = now;
    if (this.director !== null) {
      // The first touch takes over from attract mode: the world stays, the emitter is the user's now.
      this.director = null;
      this.labelUntil = now + LABEL_MS;
    }

    if (event.key === "encoder") {
      if (this.mode === "hourglass") {
        const g = this.glass!;
        if (g.state === "setup") g.minutes = nextMinutes(g.minutes, event.delta);
        return;
      }
      // A quick turn moves further: across the whole bar in a flick.
      const fast = now - this.lastWheel < 70;
      this.lastWheel = now;
      this.x = Math.max(0, Math.min(this.world.w - 1, this.x + event.delta * (fast ? 3 : 1)));
      return;
    }

    if (event.key === "back") {
      if (event.action !== "short") return;
      // Firmware 1.3.1 clears the app's screen on a short Back; the app ends anyway, but draw whole if it does not.
      this.screen.invalidate();
      this.stop();
      return;
    }

    if (this.mode === "sandbox") this.sandInput(event.key, event.action, now);
    else this.glassInput(event.key, event.action, now);
  }

  private sandInput(key: "ok" | "start", action: string, now: number): void {
    if (key === "start") {
      if (action === "press") this.pouring = true;
      else if (action === "release") this.pouring = false;
      return;
    }
    if (action === "short") {
      this.toolIndex = (this.toolIndex + 1) % TOOLS.length;
      this.labelUntil = now + LABEL_MS;
    } else if (action === "long") {
      this.mode = "hourglass";
      this.pouring = false;
      if (this.glass === null) {
        this.glass = new Hourglass(this.minutes);
        this.glassPainter = new Painter(this.glass.world);
        this.glassPainter.colors(this.theme.tones, this.theme.cursor);
      }
      this.glassPainter!.invalidate();
      this.backAt = 0;
      this.picAt = 0;
    }
  }

  private glassInput(key: "ok" | "start", action: string, now: number): void {
    const g = this.glass!;
    if (key === "start" && action === "short") {
      if (g.state === "setup") {
        this.minutes = g.minutes;
        localStorage.setItem(MINUTES_KEY, String(g.minutes));
        g.start(now);
      } else if (g.state === "running") g.pause(now);
      else if (g.state === "paused") g.start(now);
      else g.flip(now);
    } else if (key === "ok" && action === "short") {
      // Back to the full glass, the same minutes.
      g.minutes = this.minutes;
      g.fill();
    } else if (key === "ok" && action === "long") {
      this.mode = "sandbox";
      this.painter.invalidate();
      this.labelUntil = now + LABEL_MS;
      this.picAt = 0;
    }
    this.backAt = 0;
  }

  /** Releases the step timer and the input handler: with nothing left, the app ends and the bar takes the screen. */
  private stop(): void {
    console.log(`${APP}: back, quitting`);
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    clearInterval(this.checker);
    this.screen.close();
    // Not from inside the handler that is running now: the app would end while it still runs.
    setTimeout(this.unbind, 0);
  }
}

new App().start();
