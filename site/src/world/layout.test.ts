// Unit tests for the pure (no three.js) board layout + trace graph.
// Run with `npm test` (vitest). These guard the invariants the world relies on:
// every target gets a chip + dock pad, autopilot can reach every pad from spawn,
// chips don't overlap, and the layout is deterministic for the same data.
import { describe, expect, it } from 'vitest';
import data from '../generated/world-data.json';
import type { Target } from '../types';
import { buildLayout, inRect, rectsOverlap } from './layout';

const targets = (data as { targets: Target[] }).targets;

describe('buildLayout', () => {
  const L = buildLayout(targets);

  it('places every target exactly once', () => {
    expect(L.placements.length).toBe(targets.length);
    for (const t of targets) expect(L.byId.get(t.id)?.target.id).toBe(t.id);
  });

  it('keeps chip bodies from overlapping each other', () => {
    const bodies = L.placements.filter((p) => p.style !== 'testpoint').map((p) => p.body);
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++) expect(rectsOverlap(bodies[i], bodies[j])).toBe(false);
  });

  it('keeps chips on the board (edge connectors may overhang slightly, like real ones)', () => {
    for (const p of L.placements) {
      if (p.style === 'connector') {
        expect(Math.abs(p.body.x) + p.body.w / 2).toBeLessThanOrEqual(L.half.x + 1);
        expect(Math.abs(p.body.z) + p.body.d / 2).toBeLessThanOrEqual(L.half.z + 1);
        continue;
      }
      expect(Math.abs(p.body.x) + p.body.w / 2).toBeLessThanOrEqual(L.half.x);
      expect(Math.abs(p.body.z) + p.body.d / 2).toBeLessThanOrEqual(L.half.z);
    }
  });

  it('does not spawn the car inside a chip body', () => {
    for (const p of L.placements)
      if (p.style !== 'testpoint') expect(inRect(L.spawn, p.body)).toBe(false);
  });

  it('lets autopilot reach every dock pad from spawn', () => {
    const start = L.graph.splitAt(L.spawn);
    const { dist } = L.graph.dijkstra(new Map([[start, 0]]));
    for (const p of L.placements) expect(Number.isFinite(dist[p.node]), p.target.id).toBe(true);
  });

  it('is deterministic for the same data', () => {
    const L2 = buildLayout(targets);
    expect(L2.placements.map((p) => [p.target.id, p.body.x, p.body.z])).toEqual(
      L.placements.map((p) => [p.target.id, p.body.x, p.body.z]),
    );
  });
});
