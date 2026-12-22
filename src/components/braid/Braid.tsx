"use client";

import { useEffect, useRef } from "react";
import { cuts, edges, phase, RIBBONS, type Clear, type Scene } from "./geometry";
import { useStill } from "./motion-setting";

const COLOURS = ["#ffc845", "#ff7d92", "#4b9fe0", "#5accb0", "#ff9f59", "#8ed8f2"];
const TURN_MS = 7000; // one radian of the wave; a full turn takes about 44 s
const FRAME_MS = 33;

function pattern(g: CanvasRenderingContext2D, kind: "dots" | "lines") {
  const c = document.createElement("canvas");
  c.width = c.height = kind === "dots" ? 18 : 14;
  const k = c.getContext("2d")!;
  k.fillStyle = "rgba(255,255,255,.5)";
  if (kind === "dots") { k.arc(9, 9, 2.6, 0, Math.PI * 2); k.fill(); } else k.fillRect(0, 5.5, 14, 3);
  return g.createPattern(c, "repeat")!;
}

/**
 * The braided background. It is decoration only, so it is hidden from screen readers.
 * - `clearOf`: the id of the text it must stay clear of (landing page). It then fills its parent; without it, it fills the window.
 * - `hold`: drawn but not moving (pages where people read tables).
 */
export function Braid({ clearOf, hold = false }: { clearOf?: string; hold?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useStill() || hold;
  const time = useRef(0.6); // kept across pauses, so the braid carries on from where it stopped

  useEffect(() => {
    const canvas = ref.current!, g = canvas.getContext("2d");
    if (!g) return;
    const box = clearOf ? canvas.parentElement! : null, text = clearOf ? document.getElementById(clearOf) : null;
    const dots = pattern(g, "dots"), lines = pattern(g, "lines");
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const scene: Scene = { width: 0, height: 0, clear: null };
    let target: Clear | null = null, raf = 0, last = 0, seen = true;

    /** Reads sizes. The first reading, or a new window size, applies at once; later changes to the text are eased in. */
    function measure() {
      const width = box ? box.clientWidth : innerWidth;
      // The fixed canvas is 100lvh tall in CSS, which stays put when a phone's address bar slides away. innerHeight doesn't.
      const resized = width !== scene.width || (!box && canvas.clientHeight !== scene.height);
      if (text && box) {
        const t = text.getBoundingClientRect(), b = box.getBoundingClientRect();
        target = { right: t.right - b.left, bottom: t.bottom - b.top };
      }
      if (resized) {
        scene.width = width;
        // Opening "Show query" makes the parent taller; the braid keeps its shape instead of jumping.
        scene.height = box ? Math.max(box.clientHeight, innerHeight) : canvas.clientHeight;
        scene.clear = target && { ...target };
        const d = Math.min(devicePixelRatio || 1, 1.5);
        canvas.width = scene.width * d; canvas.height = scene.height * d;
        if (box) canvas.style.height = `${scene.height}px`;
        g!.setTransform(d, 0, 0, d, 0, 0);
      } else if (still) scene.clear = target && { ...target };
      if (resized || still) draw();
    }

    function draw() {
      if (!scene.width || !scene.height) return; // a window being minimised can report no size
      const t = time.current, sky = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
      g!.clearRect(0, 0, scene.width, scene.height);
      const xs = cuts(scene, t);
      const d = canvas.width / scene.width, snap = (x: number) => Math.round(x * d) / d; // whole pixels, so no seam shows between pieces
      for (let c = 0; c < xs.length - 1; c++) {
        const x0 = snap(xs[c]!), x1 = snap(xs[c + 1]!), mid = (xs[c]! + xs[c + 1]!) / 2;
        if (x1 <= x0) continue;
        const order = [...Array(RIBBONS).keys()].sort((a, b) => Math.cos(phase(scene, a, mid, t)) - Math.cos(phase(scene, b, mid, t)));
        const n = Math.max(2, Math.ceil((x1 - x0) / 5));
        for (const i of order) {
          const path = (extra: number) => {
            g!.beginPath();
            const low: [number, number][] = [];
            for (let k = 0; k <= n; k++) { const x = x0 + ((x1 - x0) * k) / n, [a, b] = edges(scene, i, x, t); g!.lineTo(x, a - extra); low.push([x, b + extra]); }
            for (const [x, y] of low.reverse()) g!.lineTo(x, y);
            g!.closePath();
          };
          path(4); g!.fillStyle = sky; g!.fill(); // the gap that shows which ribbon is on top
          path(0); g!.fillStyle = COLOURS[i]!; g!.fill();
          if (i % 2 === 0) { g!.fillStyle = i === 0 ? dots : lines; g!.fill(); }
          const shade = (x: number) => `rgba(20,50,74,${(Math.max(0, -Math.cos(phase(scene, i, x, t))) * 0.16).toFixed(3)})`;
          const s = g!.createLinearGradient(x0, 0, x1, 0);
          s.addColorStop(0, shade(x0)); s.addColorStop(1, shade(x1));
          g!.fillStyle = s; g!.fill(); // ribbons at the back are a little darker
          if (dark.matches) { g!.fillStyle = "rgba(9,22,34,.42)"; g!.fill(); }
        }
      }
    }

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      const dt = now - last;
      if (dt < FRAME_MS || !seen) return;
      last = now;
      time.current += Math.min(dt, 100) / TURN_MS; // after a hidden tab it carries on, it doesn't skip ahead
      if (scene.clear && target) {
        const e = 1 - Math.exp(-dt / 250);
        scene.clear.right += (target.right - scene.clear.right) * e;
        scene.clear.bottom += (target.bottom - scene.clear.bottom) * e;
      }
      draw();
    }

    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(box ?? document.documentElement);
    if (text) sizes.observe(text);
    addEventListener("resize", measure);
    dark.addEventListener("change", draw);
    const view = new IntersectionObserver(([e]) => { seen = e!.isIntersecting; });
    view.observe(canvas);
    if (!still) raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); sizes.disconnect(); view.disconnect(); removeEventListener("resize", measure); dark.removeEventListener("change", draw); };
  }, [clearOf, still]);

  return <canvas ref={ref} aria-hidden="true" data-braid={still ? "still" : "moving"} className={`${clearOf ? "absolute" : "fixed h-lvh"} inset-x-0 top-0 -z-10 w-full pointer-events-none`} />;
}
