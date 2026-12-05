// Toasts (testpoint facts, short notices) and the "park here" hint.
import { $, slot } from './dom';

export function toast(label: string, text: string, ms = 5200): void {
  const region = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  const tag = document.createElement('span');
  tag.className = 'silk';
  tag.textContent = label;
  const body = document.createElement('span');
  body.textContent = text;
  el.append(tag, body);
  region.append(el);
  while (region.children.length > 3) region.firstElementChild?.remove();
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 380);
  }, ms);
}

export class NearHint {
  private root = $('#near-hint');
  private label = slot(this.root, 'near-label');
  show(text: string): void { this.label.textContent = text; this.root.hidden = false; }
  hide(): void { this.root.hidden = true; }
}

export function celebrate(): void {
  const el = $('#celebrate');
  el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 5000);
}
