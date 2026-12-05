// Session state: visited targets (coverage) and the sound preference. sessionStorage only:
// no cookies, nothing leaves the browser.
import type { Target } from '../types';

const VISITED_KEY = 'sj.visited';
const CELEBRATED_KEY = 'sj.celebrated';
const SOUND_KEY = 'sj.sound';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / quota: ignore */ }
}

export class SessionState {
  readonly coreIds: string[];
  readonly testpointIds: string[];
  private visited: Set<string>;

  constructor(targets: Target[]) {
    this.coreIds = targets.filter((t) => t.kind !== 'testpoint').map((t) => t.id);
    this.testpointIds = targets.filter((t) => t.kind === 'testpoint').map((t) => t.id);
    const known = new Set(targets.map((t) => t.id));
    this.visited = new Set(read<string[]>(VISITED_KEY, []).filter((id) => known.has(id)));
  }

  get visitedIds(): string[] { return [...this.visited]; }
  isVisited(id: string): boolean { return this.visited.has(id); }

  /** Merge ids reported by the world. Returns ids that are new. */
  merge(ids: Iterable<string>): string[] {
    const fresh: string[] = [];
    const known = new Set([...this.coreIds, ...this.testpointIds]);
    for (const id of ids) {
      if (known.has(id) && !this.visited.has(id)) { this.visited.add(id); fresh.push(id); }
    }
    if (fresh.length) write(VISITED_KEY, this.visitedIds);
    return fresh;
  }

  get coreCount(): number { return this.coreIds.filter((id) => this.visited.has(id)).length; }
  get testpointCount(): number { return this.testpointIds.filter((id) => this.visited.has(id)).length; }
  get complete(): boolean { return this.coreCount === this.coreIds.length; }

  get celebrated(): boolean { return read<boolean>(CELEBRATED_KEY, false); }
  set celebrated(v: boolean) { write(CELEBRATED_KEY, v); }

  get soundOn(): boolean { return read<boolean>(SOUND_KEY, false); }
  set soundOn(v: boolean) { write(SOUND_KEY, v); }
}
