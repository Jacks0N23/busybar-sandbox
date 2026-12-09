/**
 * Drawing on the BUSY Bar with plain `fetch` to the bar itself. Nothing leaves the bar.
 *
 * One display request at a time, carrying only the elements that changed since the last one: the bar handles requests
 * one by one, and a frame that arrives while a request is out simply replaces the one waiting.
 */
import manifest from "./appmeta/manifest.json";

export const APP = manifest.id;

const API = `http://${__BUSY_ADDR__}/api`;
const DRAW = `${API}/display/draw`;

/** The app's settings, field id → value; null when the bar did not answer. */
export async function readSettings(): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${API}/apps/settings?app_id=${encodeURIComponent(APP)}`);
    if (!res.ok) return null;
    const doc = (await res.json()) as { values?: unknown };
    return doc.values !== null && typeof doc.values === "object" ? (doc.values as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The bar's local time as it gives it, with its offset from UTC, such as "2025-10-02T14:30:45+04:00"; null when it did not answer. */
export async function readTimestamp(): Promise<string | null> {
  try {
    const res = await fetch(`${API}/time`);
    if (!res.ok) return null;
    const doc = (await res.json()) as { timestamp?: unknown };
    return typeof doc.timestamp === "string" ? doc.timestamp : null;
  } catch {
    return null;
  }
}

/** A display element as the draw API takes it. `id` is the key the BUSY Bar replaces elements by. */
export type Element = { readonly id: string; readonly type: string } & Record<string, unknown>;

/** Whether two flat elements have the same fields: strings compare by content natively, with no JSON copy. */
function same(a: Element | undefined, b: Element): boolean {
  if (a === b) return true;
  if (a === undefined) return false;
  let n = 0;
  for (const key in b) {
    if (a[key] !== b[key]) return false;
    n++;
  }
  for (const _ in a) n--;
  return n === 0;
}

export class Screen {
  /** The elements as last sent, by id: compared field by field, so no JSON copy of big images is kept. */
  private sent: Record<string, Element> = {};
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

  private async post(elements: Element[]): Promise<void> {
    const res = await fetch(DRAW, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ application_name: APP, priority: 50, elements }),
    });
    if (!res.ok) throw new Error(`display/draw answered ${res.status}`);
    for (const element of elements) this.sent[element.id] = element;
  }

  private async flush(): Promise<void> {
    this.busy = true;
    try {
      while (this.dirty && !this.closed) {
        this.dirty = false;
        const frame = this.wanted;
        const changed: Element[] = [];
        for (const element of frame) if (!same(this.sent[element.id], element)) changed.push(element);
        if (changed.length === 0) continue;
        const t0 = Date.now();
        try {
          // The front first, then the back in a request of its own: two small bodies weigh less on the heap than one
          // big one, and the front is not kept waiting for the back's picture.
          const front: Element[] = [];
          const back: Element[] = [];
          for (const element of changed) (element.display === "back" ? back : front).push(element);
          if (front.length > 0) await this.post(front);
          if (back.length > 0 && !this.closed) await this.post(back);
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
