// Lazy loader for the 3D world chunk (site/src/world/index.ts, built by the world layer).
// import.meta.glob keeps this compiling and running even before that file exists: the map is
// simply empty, and the page stays in HTML mode. When it exists, Vite code-splits it into its
// own chunk (three + cannon-es), fetched only when needed.
import type { StartWorld, WorldHandle, WorldOptions } from '../types';

type WorldModule = { startWorld: StartWorld };
const real = import.meta.glob<WorldModule>('../world/index.ts');
// Dev-only stand-in for UI testing: /?mockworld (dead code in production builds).
const mock = import.meta.env.DEV ? import.meta.glob<WorldModule>('./dev-mock-world.ts') : {};
const useMock = import.meta.env.DEV && new URLSearchParams(location.search).has('mockworld');
const load = useMock ? mock['./dev-mock-world.ts'] : real['../world/index.ts'];

export const worldModuleAvailable = typeof load === 'function';

/**
 * Optional extension of the WorldHandle contract (types.ts). If the world implements it, the UI
 * uses it to switch between attract mode (camera drifts, car ignores input) and play mode.
 * Without it, the UI keeps drive keys away from the world outside play mode (see main.ts).
 */
export type ModeAwareHandle = WorldHandle & { setMode?: (mode: 'attract' | 'play') => void };

type ProgressFn = (loaded: number, total: number) => void;

export class WorldBoot {
  private promise: Promise<ModeAwareHandle> | null = null;
  private listeners = new Set<ProgressFn>();
  private last: [number, number] | null = null;
  started = 0;
  finished = 0;

  onProgress(fn: ProgressFn): () => void {
    this.listeners.add(fn);
    if (this.last) fn(...this.last);
    return () => this.listeners.delete(fn);
  }

  get pending(): boolean { return this.promise !== null && this.finished === 0; }

  start(opts: Omit<WorldOptions, 'onProgress'>): Promise<ModeAwareHandle> {
    if (this.promise) return this.promise;
    this.started = performance.now();
    this.promise = (async () => {
      if (!load) throw new Error('The 3D board is not part of this build.');
      const mod = await load();
      if (typeof mod.startWorld !== 'function') throw new Error('world module has no startWorld export');
      const handle = await mod.startWorld({
        ...opts,
        onProgress: (loaded, total) => {
          this.last = [loaded, total];
          this.listeners.forEach((fn) => fn(loaded, total));
        },
      });
      this.finished = performance.now();
      return handle as ModeAwareHandle;
    })();
    this.promise.catch(() => { this.finished = performance.now(); });
    return this.promise;
  }

  /** Seconds from start to ready (for "Verify OK · 0.9 s"). */
  get seconds(): number { return ((this.finished || performance.now()) - this.started) / 1000; }
}
