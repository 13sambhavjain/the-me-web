// ONE <dialog> for all section panels. It is filled with a clone of #sec-{id} from the page,
// so the panel shows exactly the HTML that crawlers, no-JS visitors and /plain/ get.
// Native modal dialog = focus trap + Esc; we restore focus and pause/resume the world.
import { $, slot } from './dom';
import { decodeTitle } from './hexdecode';

export class Panel {
  private dialog = $<HTMLDialogElement>('#panel');
  private body = slot(this.dialog, 'panel-body');
  private part = slot(this.dialog, 'panel-part');
  private kind = slot(this.dialog, 'panel-kind');
  private returnFocus: HTMLElement | null = null;
  currentId: string | null = null;
  onChange: (open: boolean) => void = () => {};

  constructor(private reducedMotion: boolean) {
    $('[data-action="close-panel"]', this.dialog).addEventListener('click', () => this.close());
    this.dialog.addEventListener('close', () => {
      this.currentId = null;
      this.onChange(false);
      const el = this.returnFocus;
      this.returnFocus = null;
      if (el && el.isConnected && el !== document.body) el.focus({ preventScroll: true });
    });
    // click on the backdrop closes
    this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.close(); });
    // in-panel links to other sections open that section's panel instead of scrolling the hidden page
    this.body.addEventListener('click', (e) => {
      const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#sec-"]');
      if (!a) return;
      const id = a.getAttribute('href')!.slice('#sec-'.length);
      if (document.getElementById(`sec-${id}`)) { e.preventDefault(); this.open(id); }
    });
  }

  get isOpen(): boolean { return this.dialog.open; }

  /** Returns false if there is no section for this id. */
  open(id: string): boolean {
    const src = document.getElementById(`sec-${id}`);
    if (!src) return false;
    const clone = src.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    clone.querySelectorAll('[aria-labelledby]').forEach((el) => el.removeAttribute('aria-labelledby'));
    clone.querySelectorAll<HTMLAnchorElement>('a[href^="http"]').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    const heading = clone.querySelector<HTMLElement>('h2, h3');
    if (heading) heading.id = 'panel-title';

    this.part.textContent = src.dataset.part ?? '';
    this.kind.textContent = src.dataset.kind ?? '';
    this.body.replaceChildren(...Array.from(clone.childNodes));
    this.body.dataset.kind = (src.dataset.kind ?? '').toLowerCase();
    this.body.scrollTop = 0;

    if (!this.dialog.open) {
      const active = document.activeElement as HTMLElement | null;
      this.returnFocus = active && active !== document.body ? active : null;
      this.dialog.showModal();
      this.onChange(true);
    }
    this.currentId = id;
    if (heading) decodeTitle(heading, (src.dataset.part ?? 'SJ').replace(/[^A-Z0-9]/gi, '').slice(0, 3).toUpperCase().padStart(3, '0'), this.reducedMotion);
    return true;
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }
}
