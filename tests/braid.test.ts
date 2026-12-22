// The braided background's geometry: it stays off the landing text, and its pieces join up.
import { describe, expect, it } from "vitest";
import { cuts, edges, phase, RIBBONS, type Scene } from "@/components/braid/geometry";

const SCENES: [string, Scene][] = [
  ["desktop", { width: 1440, height: 900, clear: { right: 664, bottom: 560 } }],
  ["short laptop", { width: 1280, height: 640, clear: { right: 600, bottom: 580 } }],
  ["wide screen", { width: 2560, height: 1300, clear: { right: 1200, bottom: 560 } }],
  ["tablet", { width: 768, height: 1000, clear: { right: 744, bottom: 470 } }],
  ["phone", { width: 390, height: 844, clear: { right: 370, bottom: 610 } }],
  ["small phone", { width: 320, height: 700, clear: { right: 300, bottom: 760 } }],
];
const TIMES = Array.from({ length: 40 }, (_, i) => i * 0.37);

describe("the braid", () => {
  it.each(SCENES)("never goes behind the landing text: %s", (_, s) => {
    let closest = Infinity;
    for (const t of TIMES) for (let x = 0; x <= Math.min(s.width, s.clear!.right); x += 4)
      for (let i = 0; i < RIBBONS; i++) closest = Math.min(closest, edges(s, i, x, t)[0] - s.clear!.bottom);
    expect(closest).toBeGreaterThan(8);
  });
  it("is cut only where the front-to-back order changes, across the whole width", () => {
    const s: Scene = { width: 1440, height: 900, clear: null };
    const order = (x: number, t: number) => [...Array(RIBBONS).keys()].sort((a, b) => Math.cos(phase(s, a, x, t)) - Math.cos(phase(s, b, x, t))).join();
    for (const t of TIMES) {
      const xs = cuts(s, t);
      expect(xs[0]).toBe(0);
      expect(xs.at(-1)).toBe(1440);
      for (let k = 0; k < xs.length - 1; k++) {
        const a = xs[k]!, b = xs[k + 1]!, w = b - a;
        expect(w).toBeGreaterThan(0);
        if (w > 4) expect(order(a + w * 0.05, t)).toBe(order(b - w * 0.05, t));
      }
    }
  });
});
