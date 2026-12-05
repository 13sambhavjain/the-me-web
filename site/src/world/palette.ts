// Design tokens for the 3D world (mirrors docs/ARCHITECTURE.md "Design tokens").
export const PAL = {
  mask: 0x101613,      // black solder mask
  deep: 0x0a0e0c,      // deeper background
  gold: 0xd4a84b,      // ENIG copper
  silk: 0xedeae0,      // silkscreen
  cyan: 0x36e2d9,      // signal
  red: 0xff4a3d,       // status LED
  amber: 0xffb020,
  muted: 0x9aa59f,
} as const;

export const CSS = {
  mask: '#101613',
  deep: '#0A0E0C',
  gold: '#D4A84B',
  silk: '#EDEAE0',
  cyan: '#36E2D9',
  red: '#FF4A3D',
  amber: '#FFB020',
  muted: '#9AA59F',
} as const;

/** Font family registered by fonts.ts (falls back to the generic monospace). */
export const MONO = '"TraceMono", "JetBrains Mono Variable", ui-monospace, Menlo, monospace';
