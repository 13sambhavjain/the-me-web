// "Beta / under development" notice: a short card shown once per browser on the first visit
// (plus a persistent BETA tag next to the logo, done in CSS). Built here rather than in the templates
// so it is easy to remove when the site leaves beta: delete this file, its call in main.ts and the
// `.beta` / `::after` rules in main.css.
const SEEN_KEY = 'sj.betaSeen';

export function showBetaNotice(): void {
  try { if (localStorage.getItem(SEEN_KEY)) return; } catch { /* private mode: still show */ }
  const dlg = document.createElement('dialog');
  dlg.className = 'beta';
  dlg.setAttribute('aria-labelledby', 'beta-title');
  dlg.innerHTML = `
    <div class="beta-card">
      <p class="silk beta-kicker"><span class="led led-amber" aria-hidden="true"></span>SJ-01 · beta firmware</p>
      <h2 id="beta-title">Under development</h2>
      <p>This portfolio is live but still being built. The 3D board and its game mode are being polished, so a few things may be rough or change.</p>
      <p class="beta-note">Everything important already works, and the plain page has the full CV in one place.</p>
      <div class="beta-actions">
        <button class="btn btn-primary" type="button" data-action="beta-ok" autofocus><span>Continue</span></button>
        <a class="btn btn-ghost" href="/plain/"><span>Plain view</span></a>
      </div>
    </div>`;
  document.body.append(dlg);
  const done = () => {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ }
  };
  dlg.addEventListener('close', () => { done(); dlg.remove(); });
  dlg.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t === dlg || t.closest('[data-action="beta-ok"]')) dlg.close();
    else if (t.closest('a[href="/plain/"]')) done();
  });
  dlg.showModal();
}
