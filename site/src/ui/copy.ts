// "Copy" buttons next to email/phone (server-rendered hidden; shown when the Clipboard API exists).
// Delegated, so the clones inside the panel work too.
export function initCopyButtons(): void {
  if (!navigator.clipboard?.writeText) return;
  document.querySelectorAll<HTMLButtonElement>('button.copy[data-copy]').forEach((b) => { b.hidden = false; });
  document.addEventListener('click', async (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button.copy[data-copy]');
    if (!btn) return;
    const label = btn.querySelector('span');
    try {
      await navigator.clipboard.writeText(btn.dataset.copy!);
      btn.classList.add('is-copied');
      if (label) label.textContent = 'Copied';
    } catch {
      if (label) label.textContent = 'Press ⌘/Ctrl+C';
    }
    setTimeout(() => { btn.classList.remove('is-copied'); if (label) label.textContent = 'Copy'; }, 1600);
  });
}
