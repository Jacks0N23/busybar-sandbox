/**
 * Drawing on the BUSY Bar with plain `fetch` to the bar itself. Nothing leaves the bar.
 *
 * One display request at a time, carrying only the elements that changed since the last one: the bar handles requests
 * one by one, and a frame that arrives while a request is out simply replaces the one waiting.
 */
import manifest from "./appmeta/manifest.json";

export const APP = manifest.id;

const DRAW = `http://${__BUSY_ADDR__}/api/display/draw`;

/** A display element as the draw API takes it. `id` is the key the BUSY Bar replaces elements by. */
export type Element = { readonly id: string; readonly type: string } & Record<string, unknown>;

export class Screen {
  private sent: Record<string, string> = {};
  private wanted: Element[] = [];
  private dirty = false;
  private closed = false;
  /** Whether a request is out now: the app skips drawing a new frame until it is answered. */
  busy = false;
  /** Requests answered so far, for the frame-rate log. */
  frames = 0;
  /** Ms spent waiting for those requests. */
  waited = 0;

  private readonly report: (err: unknown) => void;

  constructor(report: (err: unknown) => void) {
    this.report = report;
  }

  /** The whole frame: every element that should be on the two displays now. */
  show(elements: Element[]): void {
    if (this.closed) return;
    this.wanted = elements;
    this.dirty = true;
    if (!this.busy) void this.flush();
  }

  /** Forgets what was sent, so the next frame is drawn whole: firmware 1.3.1 clears the app's screen on Back. */
  invalidate(): void {
    this.sent = {};
  }

  close(): void {
    this.closed = true;
  }

  private async flush(): Promise<void> {
    this.busy = true;
    try {
      while (this.dirty && !this.closed) {
        this.dirty = false;
        const frame = this.wanted;
        const changed: Element[] = [];
        const texts: string[] = [];
        for (const element of frame) {
          const text = JSON.stringify(element);
          texts.push(text);
          if (this.sent[element.id] !== text) changed.push(element);
        }
        if (changed.length === 0) continue;
        const t0 = Date.now();
        try {
          const res = await fetch(DRAW, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ application_name: APP, priority: 50, elements: changed }),
          });
          if (!res.ok) throw new Error(`display/draw answered ${res.status}`);
          for (let k = 0; k < frame.length; k++) this.sent[frame[k].id] = texts[k];
          this.frames++;
          this.waited += Date.now() - t0;
        } catch (err) {
          // Draw everything again next time: the bar may have kept only part of it.
          this.sent = {};
          this.report(err);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
