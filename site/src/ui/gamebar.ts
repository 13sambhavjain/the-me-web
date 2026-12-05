// Game-mode bar (bottom-left, only while game mode is on): time trial, bugs fixed, best lap; plus the
// race timer shown while a time trial runs. The world owns that state and reports it through
// portfolio:game / portfolio:bug / portfolio:race; this only displays it.
import { BEST_RUN_KEY, type RaceDetail } from '../types';
import { $, $$, slot } from './dom';

export const fmtLap = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export class GameBar {
  readonly root = $('#gamebar');
  private timer = $('#race-timer');
  private raceBtn = $<HTMLButtonElement>('[data-action="race"]', this.root);
  private bugs = slot(this.root, 'bugs');
  private best = slot(this.root, 'best');
  private raceTime = slot(this.timer, 'race-time');
  private raceGate = slot(this.timer, 'race-gate');
  private game = false;
  private playing = false;

  constructor() {
    let stored: number | null = null;
    try { const v = Number(localStorage.getItem(BEST_RUN_KEY)); stored = v > 0 ? v : null; } catch { /* private mode */ }
    this.setBest(stored);
  }

  on(action: 'race', fn: () => void): void {
    $$<HTMLElement>(`[data-action="${action}"]`, this.root).forEach((el) =>
      el.addEventListener('click', (e) => {
        e.preventDefault();
        // a mouse click shouldn't leave focus on the button (Space would press it again instead of braking)
        if ((e as MouseEvent).detail > 0) (e.currentTarget as HTMLElement).blur();
        fn();
      }),
    );
  }

  /** Play mode entered / left. The bar itself only shows while game mode is on. */
  show(): void { this.playing = true; this.sync(); }
  hide(): void { this.playing = false; this.sync(); }
  setGame(on: boolean): void { this.game = on; this.sync(); }

  private sync(): void {
    const visible = this.playing && this.game;
    this.root.hidden = !visible;
    if (!visible) { this.timer.hidden = true; this.raceBtn.setAttribute('aria-pressed', 'false'); }
  }

  setBugs(fixed: number, total: number): void {
    this.bugs.textContent = `${fixed}/${total}`;
    this.bugs.parentElement?.classList.toggle('is-done', total > 0 && fixed >= total);
  }

  setBest(t: number | null): void { this.best.textContent = t ? fmtLap(t) : '—'; }

  race(d: RaceDetail): void {
    const running = d.phase === 'countdown' || d.phase === 'running' || d.phase === 'gate';
    this.raceBtn.setAttribute('aria-pressed', String(running));
    this.timer.hidden = !running && d.phase !== 'finish';
    this.timer.classList.toggle('is-final', d.phase === 'finish');
    if (d.phase === 'countdown') {
      this.raceTime.textContent = String(Math.max(1, Math.round(d.time)));
      this.raceGate.textContent = `${d.gates} gates · go!`;
    } else if (running) {
      this.raceTime.textContent = fmtLap(d.time);
      this.raceGate.textContent = `gate ${d.gate}/${d.gates}`;
    } else if (d.phase === 'finish') {
      this.raceTime.textContent = fmtLap(d.time);
      this.raceGate.textContent = d.isBest ? 'new best ✓' : `best ${fmtLap(d.best ?? d.time)}`;
      this.setBest(d.best);
      setTimeout(() => { if (this.timer.classList.contains('is-final')) this.timer.hidden = true; }, 4000);
    }
  }
}
