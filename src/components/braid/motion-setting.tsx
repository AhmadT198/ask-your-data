"use client";

import { Pause, Play } from "lucide-react";
import { useSyncExternalStore } from "react";

const KEY = "background-motion";
const REDUCE = "(prefers-reduced-motion: reduce)";
const listeners = new Set<() => void>();
let paused: boolean | null = null; // read from storage once, then kept here

function isPaused() {
  if (paused === null) { try { paused = localStorage.getItem(KEY) === "off"; } catch { paused = false; } }
  return paused;
}
function subscribe(f: () => void) {
  const m = matchMedia(REDUCE);
  listeners.add(f); m.addEventListener("change", f);
  return () => { listeners.delete(f); m.removeEventListener("change", f); };
}
const useReduced = () => useSyncExternalStore(subscribe, () => matchMedia(REDUCE).matches, () => true);
const usePaused = () => useSyncExternalStore(subscribe, isPaused, () => false);

/** True when the background must not move: the visitor paused it, or their computer asks for reduced motion. */
export function useStill() {
  const reduced = useReduced(), off = usePaused();
  return reduced || off;
}

/** Pauses the moving background. Not shown when reduced motion already keeps it still: pressing it would do nothing. `short`: icon only on phones. */
export function MotionToggle({ short = false }: { short?: boolean }) {
  const reduced = useReduced(), off = usePaused();
  if (reduced) return null;
  const Icon = off ? Play : Pause;
  return (
    <button type="button" className="inline-flex items-center gap-1.5 min-h-8 min-w-8 justify-center text-[0.8125rem] text-muted hover:text-text whitespace-nowrap"
      onClick={() => { paused = !off; try { localStorage.setItem(KEY, paused ? "off" : "on"); } catch { /* private mode: lasts for this visit */ } listeners.forEach((f) => f()); }}>
      <Icon size={14} aria-hidden /><span className={short ? "max-sm:sr-only" : undefined}>{off ? "Play background" : "Pause background"}</span>
    </button>
  );
}
