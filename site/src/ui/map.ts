// Board map: every target as a keyboard-accessible list. "Drive" autopilots the car there;
// "Read" opens the section straight away (no driving).
import { $, $$ } from './dom';

export class MapDialog {
  private dialog = $<HTMLDialogElement>('#map');
  private returnFocus: HTMLElement | null = null;
  onGoto: (id: string) => void = () => {};
  onOpen: (id: string) => void = () => {};
  onChange: (open: boolean) => void = () => {};

  constructor() {
    $('[data-action="close-map"]', this.dialog).addEventListener('click', () => this.close());
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) { this.close(); return; }
      const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-goto], button[data-open]');
      if (!btn) return;
      this.returnFocus = null;
      this.close();
      if (btn.dataset.open) this.onOpen(btn.dataset.open);
      else this.onGoto(btn.dataset.goto!);
    });
    this.dialog.addEventListener('close', () => {
      this.onChange(false);
      this.returnFocus?.focus({ preventScroll: true });
      this.returnFocus = null;
    });
  }

  get isOpen(): boolean { return this.dialog.open; }

  open(): void {
    if (this.dialog.open) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.dialog.showModal();
    this.onChange(true);
  }

  close(): void { if (this.dialog.open) this.dialog.close(); }

  markVisited(isVisited: (id: string) => boolean): void {
    $$<HTMLElement>('[data-state-for]', this.dialog).forEach((el) => {
      const v = isVisited(el.dataset.stateFor!);
      el.classList.toggle('is-visited', v);
      el.setAttribute('aria-label', v ? 'visited' : 'not visited');
    });
  }
}
