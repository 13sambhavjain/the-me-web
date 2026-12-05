// Dev-only harness for the world (site/world-sandbox.html). Mimics the UI layer: hero in attract
// mode, "Enter the board" → setMode('play'), fake <dialog> panel on portfolio:open, toast for
// testpoints, Enter near a chip → goto(nearId), Esc → attract. Not part of the production build.
import type { Target, WorldData, WorldHandle } from '../../types';
import { startWorld } from '../index';

const MOCK: WorldData = {
  owner: { name: 'Sambhav Jain', headline: 'Software engineer · Python tooling, protocols & applied AI', initials: 'SJ' },
  targets: ([
    ['about', 'about', 'ABOUT', true], ['resume', 'resume', 'RÉSUMÉ ROM'], ['contact', 'contact', 'I/O · CONTACT'],
    ['skills', 'skills', 'SKILLS'], ['education', 'education', 'EDUCATION'],
    ['exp-ltts-engineer', 'experience', 'L&T · ENGINEER', true], ['exp-ltts-associate', 'experience', 'L&T · ASSOC. ENG'],
    ['exp-walkover', 'experience', 'WALKOVER · INTERN'],
    ['proj-droidmacro', 'project', 'DroidMacro', true], ['proj-ctx-kit', 'project', 'ctx-kit', true], ['proj-opdly', 'project', 'OPDly', true],
    ['proj-cubekit', 'project', 'cubekit', true], ['proj-codebase-onboarding', 'project', 'Onboarding AI', true],
    ['proj-job-pipeline', 'project', 'Job pipeline'], ['proj-cards', 'project', 'Cards'], ['proj-results-scraper', 'project', 'Results scraper'],
    ['proj-minesweeper-ai', 'project', 'Minesweeper AI'], ['proj-tictactoe-ai', 'project', 'Tic-Tac-Toe AI'],
    ['proj-periodic-table', 'project', 'Periodic table'],
    ...[1, 2, 3, 4, 5, 6].map((n) => [`tp-${n}`, 'testpoint', `TP${n}`]),
  ] as [string, Target['kind'], string, boolean?][]).map(([id, kind, label, featured]) => ({
    id, kind, label, title: label, featured, fact: kind === 'testpoint' ? `Fun fact #${id}` : undefined,
  })),
};

const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const logEl = $('log');
const log = (s: string) => {
  const line = document.createElement('div');
  line.innerHTML = `<b>${new Date().toLocaleTimeString()}</b> ${s}`;
  logEl.prepend(line);
  while (logEl.childNodes.length > 60) logEl.lastChild?.remove();
};

async function loadData(): Promise<WorldData> {
  if (params.has('mock')) return MOCK;
  try {
    const r = await fetch('/src/generated/world-data.json');
    if (r.ok) return (await r.json()) as WorldData;
  } catch { /* fall through */ }
  return MOCK;
}

let world: WorldHandle | null = null;
let mode: 'attract' | 'play' = 'attract';
let nearId: string | null = null;
let muted = true;
let data: WorldData = MOCK;
const visited = new Set<string>(JSON.parse(sessionStorage.getItem('sbx-visited') ?? '[]') as string[]);

function setMode(m: 'attract' | 'play') {
  mode = m;
  world?.setMode?.(m);
  $('hero').style.display = m === 'play' ? 'none' : '';
  $('mode').textContent = `mode: ${m}`;
}

async function boot() {
  data = await loadData();
  const sel = $<HTMLSelectElement>('goto');
  sel.innerHTML = data.targets.map((t) => `<option value="${t.id}">${t.id}</option>`).join('');
  const t0 = performance.now();
  world = await startWorld({
    container: $('world'),
    data,
    quality: params.get('q') === 'low' ? 'low' : 'high',
    reducedMotion: params.has('rm') || matchMedia('(prefers-reduced-motion: reduce)').matches,
    muted,
    visited: [...visited],
    onProgress: (a, b) => log(`progress ${a}/${b}`),
  });
  log(`startWorld resolved in ${(performance.now() - t0).toFixed(0)} ms`);
  setMode(mode);
}

window.addEventListener('portfolio:ready', () => log('portfolio:ready'));
window.addEventListener('portfolio:near', (e) => {
  nearId = (e as CustomEvent).detail.id;
  log(`portfolio:near ${nearId}`);
  const n = $('near');
  n.style.display = nearId ? 'block' : 'none';
  n.textContent = nearId ? `Park on the pad (or press Enter) · ${nearId}` : '';
});
window.addEventListener('portfolio:open', (e) => {
  const id = (e as CustomEvent).detail.id as string;
  log(`portfolio:open ${id}`);
  if (mode !== 'play') return;
  const t = data.targets.find((x) => x.id === id);
  if (t?.kind === 'testpoint') {
    const toast = $('toast');
    toast.textContent = `${t.label}: ${t.fact ?? ''}`;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 3000);
    return;
  }
  world?.pause();
  $('ptitle').textContent = t?.title ?? id;
  $('pid').textContent = `#sec-${id}`;
  $<HTMLDialogElement>('panel').showModal();
});
$<HTMLDialogElement>('panel').addEventListener('close', () => world?.resume());
window.addEventListener('portfolio:visited', (e) => {
  const d = (e as CustomEvent).detail as { id: string; visited: string[]; total: number };
  d.visited.forEach((v) => visited.add(v));
  sessionStorage.setItem('sbx-visited', JSON.stringify([...visited]));
  log(`portfolio:visited ${d.id} → ${d.visited.length}/${d.total}`);
  $('coverage').textContent = `BOARD COVERAGE ${d.visited.length}/${d.total}`;
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && mode === 'play' && !document.querySelector('dialog[open]')) setMode('attract');
  if (e.code === 'Enter' && mode === 'play' && nearId && !document.querySelector('dialog[open]')) { e.preventDefault(); world?.goto(nearId); }
});

$('enter').addEventListener('click', () => setMode('play'));
$('mode').addEventListener('click', () => setMode(mode === 'play' ? 'attract' : 'play'));
$('pause').addEventListener('click', (e) => {
  const b = e.currentTarget as HTMLButtonElement;
  if (b.textContent === 'pause') { world?.pause(); b.textContent = 'resume'; } else { world?.resume(); b.textContent = 'pause'; }
});
$('mute').addEventListener('click', (e) => {
  muted = !muted;
  world?.setMuted(muted);
  (e.currentTarget as HTMLButtonElement).textContent = muted ? 'unmute' : 'mute';
});
$('go').addEventListener('click', () => { setMode('play'); world?.goto($<HTMLSelectElement>('goto').value); });
$('restart').addEventListener('click', async () => { world?.dispose(); world = null; log('disposed'); await boot(); });
$('min').addEventListener('click', () => $('dbg').classList.toggle('min'));

// stats
let frames = 0, last = performance.now();
const statLoop = (now: number) => {
  frames++;
  if (now - last > 1000) {
    const tr = (window as unknown as { __traceRoute?: { renderer: { info: { render: { calls: number; triangles: number } } } } }).__traceRoute;
    const info = tr?.renderer.info.render;
    $('stats').textContent = `${Math.round((frames * 1000) / (now - last))} fps · ${info?.calls ?? '?'} calls · ${((info?.triangles ?? 0) / 1000).toFixed(0)}k tris`;
    frames = 0; last = now;
  }
  requestAnimationFrame(statLoop);
};
requestAnimationFrame(statLoop);

void boot();
