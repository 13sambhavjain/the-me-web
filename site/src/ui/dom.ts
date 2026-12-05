// Tiny DOM helpers. The markup is server-rendered by the Python pipeline; TS only wires behaviour.

export function $<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`UI: missing element ${selector}`);
  return el;
}

export function $$<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function slot<T extends HTMLElement = HTMLElement>(root: ParentNode, name: string): T {
  return $<T>(`[data-slot="${name}"]`, root);
}

/** Announce a short message to screen readers (polite). */
export function announce(message: string): void {
  const el = document.getElementById('announcer');
  if (!el) return;
  el.textContent = '';
  // next frame so repeated identical messages are still announced
  requestAnimationFrame(() => { el.textContent = message; });
}

export const onIdle = (fn: () => void, timeout = 2000): void => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 300);
};
