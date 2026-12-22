// The shape of the braided background: six ribbons that follow one wave, each a sixth of a turn apart, so they pass
// over and under each other. Pure maths, so a test can check that no ribbon ever goes behind the landing text.

/** The landing text's right and bottom edges, in canvas pixels. The braid stays below it, or to the right of it. */
export type Clear = { right: number; bottom: number };
export type Scene = { width: number; height: number; clear: Clear | null };

export const RIBBONS = 6;
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export const wavelength = (s: Scene) => (s.width < 760 ? 420 : 680);
/** Where a ribbon is on its wave. cos > 0: in front. */
export const phase = (s: Scene, i: number, x: number, t: number) => (x * TAU) / wavelength(s) + (i * TAU) / RIBBONS + t;

/** The top and bottom of the space the braid may use at x. */
export function band(s: Scene, x: number, t: number): [number, number] {
  const u = x / Math.max(s.width, 900), h = s.height, c = s.clear;
  if (!c) return [h * (0.2 + 0.12 * Math.sin(u * 5 + t)), h * (0.86 + 0.09 * Math.sin(u * 4.2 + 2 - t))];
  if (c.right > s.width * 0.7) { // the text fills the width: everything goes below it
    const top = c.bottom + 64;
    return [top + 14 * Math.sin(u * 8 + t), Math.max(top + 220, Math.min(h - 30, top + 620)) + 34 * Math.sin(u * 5 + t)];
  }
  const low = c.bottom + 64 + 10 * Math.sin(u * 9 + t);
  return [mix(low, 110 + 34 * Math.sin(u * 7 + t), smooth(c.right - 10, c.right + 480, x)), Math.max(low + 150, h * (0.94 + 0.04 * Math.sin(u * 5 - t)))];
}

const middle = (s: Scene, i: number, x: number, t: number) => {
  const [a, b] = band(s, x, t * 0.5);
  return (a + b) / 2 + (b - a) * 0.39 * Math.sin(phase(s, i, x, t)) * (1 - 0.18 * (i % 2));
};

/** The top and bottom edge of ribbon i at x. Steep parts are widened so the ribbon keeps its thickness. */
export function edges(s: Scene, i: number, x: number, t: number): [number, number] {
  const [a, b] = band(s, x, t * 0.5), y = middle(s, i, x, t);
  const slope = (middle(s, i, x + 2, t) - middle(s, i, x - 2, t)) / 4;
  const half = Math.min((b - a) * 0.075, 44) * Math.min(2.1, Math.hypot(1, slope));
  return [y - half, y + half];
}

/** The x positions where the front-to-back order changes. Between two of them the ribbons can be drawn whole. */
export function cuts(s: Scene, t: number): number[] {
  const step = wavelength(s) / (RIBBONS * 2);
  const offset = ((((-t / TAU) * wavelength(s)) % step) + step) % step;
  const out = [0];
  for (let x = offset; x < s.width; x += step) if (x > 0.5) out.push(x);
  return [...out, s.width];
}
