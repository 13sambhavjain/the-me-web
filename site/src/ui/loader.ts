// "Firmware flash" loader: honest progress (from the world's onProgress), elapsed time,
// and "Verify OK · 0.9 s" at the end. Skip and Plain view are visible from the first frame.
import { $, slot } from './dom';

const hex = (n: number) => '0x' + Math.max(0, Math.round(n)).toString(16).toUpperCase().padStart(4, '0');

export class Loader {
  private root = $('#loader');
  private bar = $('.loader-bar', this.root);
  private fill = slot(this.root, 'loader-fill');
  private stage = slot(this.root, 'loader-stage');
  private addr = slot(this.root, 'loader-addr');
  private time = slot(this.root, 'loader-time');
  private t0 = 0;
  private raf = 0;
  onSkip: () => void = () => {};

  constructor() {
    $('[data-action="skip"]', this.root).addEventListener('click', () => this.onSkip());
  }

  get visible(): boolean { return !this.root.hidden; }

  show(): void {
    this.root.classList.remove('is-done', 'is-failed');
    this.root.hidden = false;
    this.t0 = performance.now();
    this.indeterminate('fetch', 'world.bin …');
    const tick = () => {
      this.time.textContent = `${((performance.now() - this.t0) / 1000).toFixed(2)} s`;
      this.raf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(this.raf);
    tick();
    $<HTMLButtonElement>('[data-action="skip"]', this.root).focus({ preventScroll: true });
  }

  indeterminate(stage: string, detail: string): void {
    this.bar.classList.add('is-indeterminate');
    this.bar.removeAttribute('aria-valuenow');
    this.stage.textContent = stage;
    this.addr.textContent = detail;
  }

  progress(loaded: number, total: number): void {
    if (!total) return;
    const pct = Math.min(100, (loaded / total) * 100);
    this.bar.classList.remove('is-indeterminate');
    this.bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    this.fill.style.width = `${pct}%`;
    this.stage.textContent = pct >= 100 ? 'verify' : 'write';
    this.addr.textContent = `${hex(loaded)} / ${hex(total)}`;
  }

  done(seconds: number): Promise<void> {
    cancelAnimationFrame(this.raf);
    this.bar.classList.remove('is-indeterminate');
    this.bar.setAttribute('aria-valuenow', '100');
    this.fill.style.width = '100%';
    this.root.classList.add('is-done');
    this.stage.textContent = 'Verify OK';
    this.addr.textContent = '';
    this.time.textContent = `${seconds.toFixed(1)} s`;
    return new Promise((r) => setTimeout(r, 650));
  }

  fail(reason: string): Promise<void> {
    cancelAnimationFrame(this.raf);
    this.bar.classList.remove('is-indeterminate');
    this.fill.style.width = '100%';
    this.root.classList.add('is-failed');
    this.stage.textContent = 'Verify FAILED';
    this.addr.textContent = `· ${reason} Staying on the page.`;
    return new Promise((r) => setTimeout(r, 2200));
  }

  hide(): void {
    cancelAnimationFrame(this.raf);
    this.root.hidden = true;
  }
}
