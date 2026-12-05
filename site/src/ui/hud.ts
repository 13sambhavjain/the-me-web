// Play-mode HUD: name · Résumé · Contact · Plain · Map · Driving view · Game · Sound · BOARD COVERAGE n/N · Exit.
import type { View } from '../types';
import { $, $$, slot } from './dom';

export class Hud {
  readonly root = $('#hud');
  private count = slot(this.root, 'cov-count');
  private tp = slot(this.root, 'cov-tp');
  private coverage = slot(this.root, 'coverage');
  private segments = $$<HTMLElement>('.cov-bar i', this.root);
  private soundBtn = $<HTMLButtonElement>('[data-action="sound"]', this.root);
  private soundLabel = slot(this.root, 'sound-label');
  private viewBtn = $<HTMLButtonElement>('[data-action="view"]', this.root);
  private viewLabel = slot(this.root, 'view-label');
  private gameBtn = $<HTMLButtonElement>('[data-action="game"]', this.root);
  view: View = 'top';
  game = false;

  on(action: 'contact' | 'map' | 'sound' | 'exit' | 'view' | 'game', fn: () => void): void {
    $$<HTMLElement>(`[data-action="${action}"]`, this.root).forEach((el) =>
      el.addEventListener('click', (e) => {
        e.preventDefault();
        // toggles clicked with the mouse shouldn't keep focus (Space would press them again instead of braking)
        if ((action === 'view' || action === 'game' || action === 'sound') && (e as MouseEvent).detail > 0) (e.currentTarget as HTMLElement).blur();
        fn();
      }),
    );
  }

  setView(v: View): void {
    this.view = v;
    this.viewBtn.setAttribute('aria-pressed', String(v === 'chase'));
    this.viewLabel.textContent = v === 'chase' ? 'Top view' : 'Driving view';
  }

  setGame(on: boolean): void {
    this.game = on;
    this.gameBtn.setAttribute('aria-pressed', String(on));
  }

  show(): void { this.root.hidden = false; }
  hide(): void { this.root.hidden = true; }

  setCoverage(n: number, total: number, tp: number, tpTotal: number): void {
    this.count.textContent = `${n}/${total}`;
    this.segments.forEach((s, i) => s.classList.toggle('is-on', i < n));
    this.coverage.classList.toggle('is-complete', n >= total);
    this.coverage.setAttribute('aria-label', `Board coverage ${n} of ${total}`);
    this.tp.hidden = tp === 0;
    this.tp.textContent = `+TP ${tp}/${tpTotal}`;
  }

  setSound(on: boolean): void {
    this.soundBtn.setAttribute('aria-pressed', String(on));
    this.soundLabel.textContent = on ? 'Sound on' : 'Sound off';
  }
}
