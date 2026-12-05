// Shared contract between the HTML/UI layer (site/src/main.ts, site/src/ui/*)
// and the 3D world (site/src/world/*). Change only with care: both sides depend on it.
// See docs/ARCHITECTURE.md.

/** What a dock target in the world represents. */
export type TargetKind =
  | 'about'      // central CPU, spawn point
  | 'experience' // one ECU per role on the bus ring
  | 'project'    // daughterboards / expansion modules
  | 'skills'     // passive-component field
  | 'education'  // EEPROM bank (education + achievements + test scores)
  | 'contact'    // I/O connector on the board edge
  | 'resume'     // ROM chip next to spawn
  | 'testpoint'; // hidden fun-fact pads TP1..TPn (small, optional to find)

export interface Target {
  /** Unique id. The HTML layer has a matching <section id="sec-{id}"> holding the panel content. */
  id: string;
  kind: TargetKind;
  /** Short label for silkscreen (<= 18 chars ideally), e.g. "cubekit", "L&T · ENGINEER". */
  label: string;
  /** Longer title for tooltips / HUD. */
  title: string;
  /** Optional chip part number for flavour, e.g. "SJ-01", "U7". */
  part?: string;
  /** Featured items get bigger chips / prominent placement. */
  featured?: boolean;
  /** For testpoints: the one-line fun fact (shown in a toast instead of a panel). */
  fact?: string;
}

/** Embedded in index.html as <script type="application/json" id="world-data">. */
export interface WorldData {
  targets: Target[];
  /** Name + headline for in-world silkscreen. */
  owner: { name: string; headline: string; initials: string };
}

export type Quality = 'high' | 'low';

export interface WorldOptions {
  container: HTMLElement;      // element the world appends its <canvas> to (aria-hidden)
  data: WorldData;
  quality: Quality;            // 'low' on mobile/low-memory: DPR 1.25, no bloom, fewer particles
  reducedMotion: boolean;      // no camera shake, instant transitions, autopilot-first
  muted: boolean;              // sound starts muted
  visited: string[];           // ids already visited (restored from sessionStorage by UI)
  onProgress?: (loaded: number, total: number) => void; // loading progress for the "firmware flash" loader
}

export interface WorldHandle {
  /** Autopilot the car to a target, then emit portfolio:open for it. */
  goto(id: string): void;
  /** Pause rendering + input (e.g. while a panel is open or tab hidden). */
  pause(): void;
  resume(): void;
  setMuted(muted: boolean): void;
  /**
   * Optional (added by lead): 'attract' = cinematic camera drift behind the hero, car input disabled;
   * 'play' = car controls enabled, follow camera. UI calls this when entering/leaving play mode.
   */
  setMode?(mode: 'attract' | 'play'): void;
  /** Optional: camera view in play mode. 'top' = the board from above (default), 'chase' = driving view behind the car. */
  setView?(view: View): void;
  /** Optional: start the "signal run" time trial (turns game mode on), or abort the one in progress. */
  toggleRace?(): void;
  /** Optional: game mode (boost pads, bugs, time-trial gates). Off by default: the board shows only its design. */
  setGame?(on: boolean): void;
  dispose(): void;
}

export type View = 'top' | 'chase';

/** localStorage key for the best time-trial lap in seconds (written by the world, read by the HUD). */
export const BEST_RUN_KEY = 'sj.bestRun';

/** The world module (site/src/world/index.ts) must export this. */
export type StartWorld = (opts: WorldOptions) => Promise<WorldHandle>;

// ---- DOM CustomEvents on `window` (the only coupling besides the API above) ----
// world -> UI
//   'portfolio:open'     detail: { id: string }      car docked on a target: UI opens its panel (testpoint: UI shows toast with fact)
//   'portfolio:visited'  detail: { id: string; visited: string[]; total: number }  coverage update
//   'portfolio:near'     detail: { id: string | null }  car is near a target (UI may show "Park here to open" hint)
//   'portfolio:ready'    detail: {}                   first frame rendered
//   'portfolio:view'     detail: { view }              camera view changed (V key or setView)
//   'portfolio:game'     detail: { on }                game mode switched (G key or setGame)
//   'portfolio:bug'      detail: { fixed, total, msg } the car squashed a bug (bug hunt)
//   'portfolio:race'     detail: RaceDetail           time trial state (also ~10x/s while running)
// UI -> world: use WorldHandle methods (goto/pause/resume/setMuted/setView/toggleRace/setGame). UI dispatches nothing to the world via events.
export interface OpenDetail { id: string }
export interface VisitedDetail { id: string; visited: string[]; total: number }
export interface NearDetail { id: string | null }
export interface ViewDetail { view: View }
export interface GameDetail { on: boolean }
export interface BugDetail { fixed: number; total: number; msg: string }
export interface RaceDetail {
  phase: 'countdown' | 'running' | 'gate' | 'finish' | 'abort';
  /** Seconds since the start (countdown: seconds left). */
  time: number;
  gate: number;
  gates: number;
  best: number | null;
  isBest?: boolean;
}
