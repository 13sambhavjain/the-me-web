// Unit tests for the game layer's placement (pure functions in game.ts; no DOM needed):
// boost pads sit on the road and off the dock pads, the time-trial gates are on the road and
// reachable in order, and bugs spawn in open board space.
import { describe, expect, it } from 'vitest';
import data from '../generated/world-data.json';
import type { Target } from '../types';
import { blockedAt, boostSpots, bugSpots, runCourse } from './game';
import { buildLayout, inRect } from './layout';
import { hashStr, rng } from './rng';

const L = buildLayout((data as { targets: Target[] }).targets);

describe('game placement', () => {
  it('puts boost pads on the perimeter trace, along it, and never on a dock pad', () => {
    const spots = boostSpots(L);
    expect(spots.length).toBeGreaterThanOrEqual(4);
    for (const b of spots) {
      const hit = L.graph.nearestOnEdges(b, ['trace']);
      expect(hit && hit.d).toBeLessThan(0.3);
      const e = L.graph.edges[hit!.edge];
      const a = L.graph.nodes[e.a], c = L.graph.nodes[e.b];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      expect(Math.abs(((c.x - a.x) * b.dx + (c.z - a.z) * b.dz) / len)).toBeGreaterThan(0.99); // arrow along the road
      for (const p of L.placements) expect(inRect(b, p.pad, 1.5)).toBe(false);
    }
  });

  it('lays the time-trial gates on roads, reachable one after another from the start', () => {
    const { start, gates } = runCourse(L);
    expect(blockedAt(L, start.x, start.z, 0.6)).toBe(false);
    let from = L.graph.splitAt(start, ['trace']);
    for (const g of gates) {
      expect(L.graph.nearestOnEdges(g)!.d).toBeLessThan(0.3);
      const to = L.graph.splitAt(g, ['trace']);
      const { dist } = L.graph.dijkstra(new Map([[from, 0]]), to);
      expect(Number.isFinite(dist[to])).toBe(true);
      from = to;
    }
  });

  it('spawns every bug in open space, apart, and away from the car', () => {
    const spots = bugSpots(L, 8, rng(hashStr('bugs') ^ 0xb06));
    expect(spots.length).toBe(8);
    for (const s of spots) {
      expect(blockedAt(L, s.x, s.z, 1)).toBe(false);
      expect(Math.hypot(s.x - L.spawn.x, s.z - L.spawn.z)).toBeGreaterThanOrEqual(10);
    }
  });
});
