// Capability detection → decides between attract mode (world loads behind the hero),
// click-to-enter (world loads only on "Enter the board"), or page-only (no WebGL2).
import type { Quality } from '../types';

export interface Capabilities {
  webgl2: boolean;
  reducedMotion: boolean;
  lowMemory: boolean;
  coarsePointer: boolean;
  smallScreen: boolean;
  saveData: boolean;
  /** Load the world automatically after first paint and let it idle behind the hero. */
  attract: boolean;
  quality: Quality;
  /** `?play` in the URL: enter play mode straight away (handy for sharing/testing). */
  autoPlay: boolean;
}

function hasWebGL2(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function detectCapabilities(): Capabilities {
  const q = new URLSearchParams(location.search);
  const mq = (query: string) => window.matchMedia(query).matches;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };

  const webgl2 = !q.has('nowebgl') && hasWebGL2();
  const reducedMotion = mq('(prefers-reduced-motion: reduce)');
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4;
  const coarsePointer = mq('(pointer: coarse)') && !mq('(pointer: fine)');
  const smallScreen = mq('(max-width: 760px)');
  const saveData = nav.connection?.saveData === true;
  const attract = webgl2 && !reducedMotion && !lowMemory && !coarsePointer && !smallScreen && !saveData && !q.has('noattract');
  const quality: Quality = coarsePointer || lowMemory || smallScreen ? 'low' : 'high';
  return { webgl2, reducedMotion, lowMemory, coarsePointer, smallScreen, saveData, attract, quality, autoPlay: q.has('play') };
}
