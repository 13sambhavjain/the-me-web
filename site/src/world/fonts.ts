// Self-hosted JetBrains Mono for silkscreen canvases (falls back to the generic monospace).
import monoUrl from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url';

let loaded: Promise<boolean> | null = null;

export function loadFonts(): Promise<boolean> {
  if (loaded) return loaded;
  loaded = (async () => {
    try {
      if (typeof FontFace === 'undefined') return false;
      const face = new FontFace('TraceMono', `url(${monoUrl}) format('woff2')`, { weight: '100 800', style: 'normal' });
      await face.load();
      document.fonts.add(face);
      return true;
    } catch {
      return false;
    }
  })();
  return loaded;
}
