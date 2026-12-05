// Trace graph: nodes on the copper roads, edges between them. Used for rendering roads,
// autopilot (A*) and signal-pulse wayfinding (Dijkstra from the car).

export interface V2 { x: number; z: number }
export type EdgeStyle = 'bus' | 'trace' | 'stub' | 'thin';
export interface Edge { a: number; b: number; style: EdgeStyle; len: number; dead?: boolean }

export class Graph {
  nodes: V2[] = [];
  edges: Edge[] = [];
  adj: number[][] = [];

  addNode(p: V2): number {
    this.nodes.push({ x: p.x, z: p.z });
    this.adj.push([]);
    return this.nodes.length - 1;
  }

  addEdge(a: number, b: number, style: EdgeStyle): number {
    if (a === b) return -1;
    const pa = this.nodes[a], pb = this.nodes[b];
    const e: Edge = { a, b, style, len: Math.hypot(pb.x - pa.x, pb.z - pa.z) };
    this.edges.push(e);
    const i = this.edges.length - 1;
    this.adj[a].push(i);
    this.adj[b].push(i);
    return i;
  }

  /** Add a polyline of nodes (optionally closed); returns node ids. */
  addPolyline(pts: V2[], style: EdgeStyle, closed = false): number[] {
    const ids = pts.map((p) => this.addNode(p));
    for (let i = 0; i < ids.length - 1; i++) this.addEdge(ids[i], ids[i + 1], style);
    if (closed && ids.length > 2) this.addEdge(ids[ids.length - 1], ids[0], style);
    return ids;
  }

  /** Nearest point on any live edge (optionally restricted to styles). */
  nearestOnEdges(p: V2, styles?: EdgeStyle[]): { edge: number; t: number; d: number; x: number; z: number } | null {
    let best: { edge: number; t: number; d: number; x: number; z: number } | null = null;
    this.edges.forEach((e, i) => {
      if (e.dead) return;
      if (styles && !styles.includes(e.style)) return;
      const a = this.nodes[e.a], b = this.nodes[e.b];
      const dx = b.x - a.x, dz = b.z - a.z;
      const l2 = dx * dx + dz * dz || 1e-9;
      let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const x = a.x + dx * t, z = a.z + dz * t;
      const d = Math.hypot(p.x - x, p.z - z);
      if (!best || d < best.d) best = { edge: i, t, d, x, z };
    });
    return best;
  }

  /** Insert a node on the nearest edge at the foot of p (or reuse an endpoint if close). */
  splitAt(p: V2, styles?: EdgeStyle[]): number {
    const hit = this.nearestOnEdges(p, styles);
    if (!hit) return this.addNode(p);
    const e = this.edges[hit.edge];
    const a = this.nodes[e.a], b = this.nodes[e.b];
    if (Math.hypot(a.x - hit.x, a.z - hit.z) < 0.35) return e.a;
    if (Math.hypot(b.x - hit.x, b.z - hit.z) < 0.35) return e.b;
    const n = this.addNode({ x: hit.x, z: hit.z });
    // kill old edge, replace by two
    e.dead = true;
    this.adj[e.a] = this.adj[e.a].filter((i) => i !== hit.edge);
    this.adj[e.b] = this.adj[e.b].filter((i) => i !== hit.edge);
    this.addEdge(e.a, n, e.style);
    this.addEdge(n, e.b, e.style);
    return n;
  }

  liveEdges(): Edge[] {
    return this.edges.filter((e) => !e.dead);
  }

  other(edgeIdx: number, node: number): number {
    const e = this.edges[edgeIdx];
    return e.a === node ? e.b : e.a;
  }

  /**
   * Multi-source Dijkstra. `sources` maps node -> initial cost. Returns dist + prev arrays.
   * Graph is small (a few hundred nodes) so a simple O(n^2) frontier scan is fine.
   */
  dijkstra(sources: Map<number, number>, goal?: number): { dist: Float64Array; prev: Int32Array } {
    const n = this.nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    sources.forEach((c, id) => { dist[id] = Math.min(dist[id], c); });
    const goalP = goal !== undefined ? this.nodes[goal] : null;
    const h = (i: number) => (goalP ? Math.hypot(this.nodes[i].x - goalP.x, this.nodes[i].z - goalP.z) : 0);
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) {
        if (done[i] || dist[i] === Infinity) continue;
        const f = dist[i] + h(i); // A* when goal given
        if (f < best) { best = f; u = i; }
      }
      if (u < 0) break;
      done[u] = 1;
      if (u === goal) break;
      for (const ei of this.adj[u]) {
        const e = this.edges[ei];
        if (e.dead) continue;
        const v = e.a === u ? e.b : e.a;
        const nd = dist[u] + e.len;
        if (nd < dist[v]) { dist[v] = nd; prev[v] = u; }
      }
    }
    return { dist, prev };
  }

  pathTo(prev: Int32Array, goal: number): number[] {
    const out: number[] = [];
    let c = goal;
    let guard = 0;
    while (c >= 0 && guard++ < 10000) { out.push(c); c = prev[c]; }
    return out.reverse();
  }
}
