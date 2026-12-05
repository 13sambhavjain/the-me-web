// DEV ONLY (`npm run dev`, then open /?mockworld): a stand-in for site/src/world/index.ts that
// implements the same StartWorld contract with a flat 2D canvas, so the UI layer (loader, HUD,
// panels, map, coverage, toasts) can be tested before / without the real 3D world.
// Keys in play mode: 1–9 / 0 dock on targets in order · T docks the next testpoint · N toggles "near".
// Never shipped: ui/world-loader.ts only references it behind import.meta.env.DEV.
import type { StartWorld, Target, WorldHandle } from '../types';

export const startWorld: StartWorld = async (opts) => {
  const { container, data } = opts;
  const total = 64;
  for (let i = 1; i <= total; i += 8) {
    await new Promise((r) => setTimeout(r, 60));
    opts.onProgress?.(Math.min(i + 7, total), total);
  }
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.append(canvas);
  const ctx = canvas.getContext('2d')!;
  const visited = new Set(opts.visited);
  const core = data.targets.filter((t) => t.kind !== 'testpoint');
  const tps = data.targets.filter((t) => t.kind === 'testpoint');
  let paused = false;
  let mode: 'attract' | 'play' = 'attract';
  let near: string | null = null;
  let t0 = performance.now();

  const emit = (name: string, detail: object) => window.dispatchEvent(new CustomEvent(name, { detail }));
  const dock = (t: Target) => {
    visited.add(t.id);
    emit('portfolio:visited', { id: t.id, visited: [...visited], total: core.length });
    emit('portfolio:open', { id: t.id });
  };

  const draw = () => {
    if (!paused) {
      const dpr = Math.min(devicePixelRatio, 1.5);
      const w = (canvas.width = container.clientWidth * dpr);
      const h = (canvas.height = container.clientHeight * dpr);
      ctx.fillStyle = '#101613';
      ctx.fillRect(0, 0, w, h);
      const time = (performance.now() - t0) / 1000;
      core.forEach((t, i) => {
        const x = (0.45 + 0.5 * ((i % 5) / 5)) * w + Math.sin(time * 0.3 + i) * 6 * dpr;
        const y = (0.12 + 0.8 * (Math.floor(i / 5) / 4)) * h;
        ctx.strokeStyle = visited.has(t.id) ? '#D4A84B' : 'rgba(212,168,75,.35)';
        ctx.lineWidth = 2 * dpr;
        ctx.strokeRect(x, y, 110 * dpr, 60 * dpr);
        ctx.fillStyle = t.id === near ? '#36E2D9' : '#EDEAE0';
        ctx.font = `${11 * dpr}px monospace`;
        ctx.fillText(`${t.part ?? ''} ${t.label}`.slice(0, 18), x + 8 * dpr, y + 34 * dpr);
      });
      ctx.fillStyle = '#9AA59F';
      ctx.fillText(`MOCK WORLD · mode=${mode}`, 16 * dpr, h - 16 * dpr);
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(() => { draw(); emit('portfolio:ready', {}); });

  let tpIndex = 0;
  window.addEventListener('keydown', (e) => {
    if (paused || mode !== 'play') return;
    const n = '1234567890'.indexOf(e.key);
    if (n >= 0 && core[n]) dock(core[n]);
    if (e.key === 't' && tps[tpIndex]) dock(tps[tpIndex++ % tps.length]);
    if (e.key === 'n') { near = near ? null : core[3].id; emit('portfolio:near', { id: near }); }
  });

  return {
    goto(id) {
      const t = data.targets.find((x) => x.id === id);
      if (t) setTimeout(() => dock(t), 350);
    },
    pause() { paused = true; console.debug('[mock world] pause'); },
    resume() { paused = false; t0 = performance.now(); console.debug('[mock world] resume'); },
    setMuted(m) { console.debug('[mock world] muted', m); },
    dispose() { canvas.remove(); },
    // optional extension (see ui/world-loader.ts ModeAwareHandle)
    setMode(m: 'attract' | 'play') { mode = m; console.debug('[mock world] mode', m); },
  } as WorldHandle;
};
