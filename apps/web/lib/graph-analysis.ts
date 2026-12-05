import type { GraphEdge, GraphResult } from "@networker/shared";

/**
 * Graph analysis over the loaded graph — pure functions, no Cypher, no I/O.
 * The 300-node workspace cap keeps exact algorithms cheap. UI panels and
 * tables share these so numbers never disagree.
 */

export const CONFIDENCE_WEIGHT: Record<string, number> = {
  verified: 3,
  inferred: 2,
  unconfirmed: 1,
};

export function confidenceWeight(confidence: string): number {
  return CONFIDENCE_WEIGHT[confidence] ?? 1;
}

function adjacency(g: GraphResult): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const n of g.nodes) adj.set(n.id, new Set());
  for (const e of g.edges) {
    adj.get(e.from_id)?.add(e.to_id);
    adj.get(e.to_id)?.add(e.from_id);
  }
  return adj;
}

export function degreeOf(g: GraphResult): Map<string, number> {
  const adj = adjacency(g);
  return new Map([...adj].map(([id, nb]) => [id, nb.size]));
}

export interface Broker {
  id: string;
  score: number;
  /** Representative ids of the two largest separated groups. */
  bridges: [string, string] | null;
}

/** Brandes betweenness (undirected). Returns top-N brokers. */
export function computeBrokers(g: GraphResult, top = 5): Broker[] {
  const adj = adjacency(g);
  const ids = [...adj.keys()];
  const between = new Map(ids.map((id) => [id, 0]));
  for (const s of ids) {
    const stack: string[] = [];
    const pred = new Map(ids.map((id) => [id, [] as string[]]));
    const dist = new Map(ids.map((id) => [id, -1]));
    const sigma = new Map(ids.map((id) => [id, 0]));
    dist.set(s, 0);
    sigma.set(s, 1);
    const queue: string[] = [s];
    while (queue.length > 0) {
      const v = queue.shift()!;
      stack.push(v);
      for (const w of adj.get(v) ?? []) {
        if (dist.get(w) === -1) {
          dist.set(w, dist.get(v)! + 1);
          queue.push(w);
        }
        if (dist.get(w) === dist.get(v)! + 1) {
          sigma.set(w, sigma.get(w)! + sigma.get(v)!);
          pred.get(w)!.push(v);
        }
      }
    }
    const delta = new Map(ids.map((id) => [id, 0]));
    while (stack.length > 0) {
      const w = stack.pop()!;
      for (const v of pred.get(w) ?? []) {
        delta.set(v, delta.get(v)! + (sigma.get(v)! / sigma.get(w)!) * (1 + delta.get(w)!));
      }
      if (w !== s) between.set(w, between.get(w)! + delta.get(w)!);
    }
  }
  for (const id of ids) between.set(id, between.get(id)! / 2);
  return ids
    .map((id) => ({ id, score: between.get(id)!, bridges: bridgesOf(adj, id) }))
    .filter((b) => b.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, top);
}

/** Two group representatives separated by removing `cut`, or null. */
function bridgesOf(adj: Map<string, Set<string>>, cut: string): [string, string] | null {
  const seen = new Set([cut]);
  const groups: string[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const group: string[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const v = queue.shift()!;
      group.push(v);
      for (const w of adj.get(v) ?? []) {
        if (!seen.has(w)) {
          seen.add(w);
          queue.push(w);
        }
      }
    }
    groups.push(group);
  }
  groups.sort((a, b) => b.length - a.length);
  if (groups.length >= 2) return [groups[0][0], groups[1][0]];
  return null;
}

/**
 * Community detection via greedy modularity maximization
 * (Clauset-Newman-Moore). Deterministic: ties break on sorted community
 * keys, so the same graph always yields the same groups. Label propagation
 * was tried first but floods across single bridge edges (two triangles
 * joined by one edge collapse to one group); modularity keeps them apart.
 * Returns node id -> community index (0..k-1).
 */
export function detectCommunities(g: GraphResult): Map<string, number> {
  const ids = g.nodes.map((n) => n.id).sort();
  // Undirected edge weights (parallel edges add up).
  const weight = new Map<string, number>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const e of g.edges) {
    if (e.from_id === e.to_id) continue;
    const k = pairKey(e.from_id, e.to_id);
    weight.set(k, (weight.get(k) ?? 0) + 1);
  }
  let m = 0;
  for (const w of weight.values()) m += w;
  if (m === 0) return new Map(ids.map((id) => [id, 0]));

  // Each node starts in its own community, keyed by sorted member list.
  const members = new Map<string, Set<string>>(ids.map((id) => [id, new Set([id])]));
  const degree = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const [k, w] of weight) {
    const [a, b] = k.split("|") as [string, string];
    degree.set(a, (degree.get(a) ?? 0) + w);
    degree.set(b, (degree.get(b) ?? 0) + w);
  }
  const commOf = new Map(ids.map((id) => [id, id]));
  const commDegree = (c: string) =>
    [...(members.get(c) ?? [])].reduce((t, id) => t + (degree.get(id) ?? 0), 0);

  for (;;) {
    // Aggregate inter-community weight per pair.
    const between = new Map<string, number>();
    for (const [k, w] of weight) {
      const [a, b] = k.split("|") as [string, string];
      const ca = commOf.get(a)!;
      const cb = commOf.get(b)!;
      if (ca === cb) continue;
      const pk = pairKey(ca, cb);
      between.set(pk, (between.get(pk) ?? 0) + w);
    }
    let bestKey: string | null = null;
    let bestGain = 0;
    for (const pk of [...between.keys()].sort()) {
      const [ca, cb] = pk.split("|") as [string, string];
      const eij = (between.get(pk) ?? 0) / m;
      const gain = 2 * (eij - (commDegree(ca) * commDegree(cb)) / (4 * m * m));
      if (gain > bestGain + 1e-12) {
        bestGain = gain;
        bestKey = pk;
      }
    }
    if (bestKey === null) break;
    const [ca, cb] = bestKey.split("|") as [string, string];
    const keep = ca < cb ? ca : cb;
    const drop = ca < cb ? cb : ca;
    for (const id of members.get(drop) ?? []) {
      members.get(keep)!.add(id);
    }
    members.delete(drop);
    // Re-key by sorted members so keys stay canonical.
    const rekeyed = new Map<string, Set<string>>();
    for (const s of members.values()) rekeyed.set([...s].sort().join("|"), s);
    members.clear();
    for (const [k, s] of rekeyed) members.set(k, s);
    for (const [k, s] of members) for (const id of s) commOf.set(id, k);
  }

  const keys = [...members.keys()].sort();
  const out = new Map<string, number>();
  keys.forEach((k, i) => {
    for (const id of members.get(k) ?? []) out.set(id, i);
  });
  for (const id of ids) if (!out.has(id)) out.set(id, keys.length);
  return out;
}

export interface FlaggedEdge {
  edge: GraphEdge;
  reason: string;
}

const YEAR_MS = 365.25 * 24 * 3600 * 1000;

function edgeTime(e: GraphEdge): number | null {
  const v = e.start_date ?? null;
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Weak ties: unconfirmed, or inferred older than 2 years. */
export function weakTies(g: GraphResult, now = Date.now()): FlaggedEdge[] {
  const out: FlaggedEdge[] = [];
  for (const e of g.edges) {
    if (e.confidence === "unconfirmed") {
      out.push({ edge: e, reason: "unconfirmed — no verification" });
    } else if (e.confidence === "inferred") {
      const t = edgeTime(e);
      if (t !== null && now - t > 2 * YEAR_MS) {
        out.push({ edge: e, reason: "inferred over 2 years ago, never verified" });
      }
    }
  }
  return out;
}

/** Stale ties: ended in the past, or started 10+ years ago and unverified. */
export function staleTies(g: GraphResult, now = Date.now()): FlaggedEdge[] {
  const out: FlaggedEdge[] = [];
  for (const e of g.edges) {
    if (e.end_date) {
      const t = new Date(e.end_date).getTime();
      if (!Number.isNaN(t) && t < now) {
        out.push({ edge: e, reason: `ended ${e.end_date}` });
        continue;
      }
    }
    const t = edgeTime(e);
    if (t !== null && now - t > 10 * YEAR_MS && e.confidence !== "verified") {
      out.push({ edge: e, reason: "started 10+ years ago, never verified" });
    }
  }
  return out;
}

/** Articulation points: nodes whose removal disconnects the loaded graph. */
export function singlePointsOfFailure(g: GraphResult): string[] {
  const adj = adjacency(g);
  const ids = [...adj.keys()];
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const ap = new Set<string>();
  let time = 0;
  const dfs = (u: string) => {
    disc.set(u, time);
    low.set(u, time);
    time++;
    let children = 0;
    for (const v of adj.get(u) ?? []) {
      if (!disc.has(v)) {
        children++;
        parent.set(v, u);
        dfs(v);
        low.set(u, Math.min(low.get(u)!, low.get(v)!));
        if (parent.get(u) !== null && low.get(v)! >= disc.get(u)!) ap.add(u);
        if (parent.get(u) === null && children > 1) ap.add(u);
      } else if (v !== parent.get(u)) {
        low.set(u, Math.min(low.get(u)!, disc.get(v)!));
      }
    }
  };
  for (const id of ids) {
    if (!disc.has(id)) {
      parent.set(id, null);
      dfs(id);
    }
  }
  return [...ap];
}

/** Hop distance from `root` over the loaded graph (undirected BFS). */
export function hopDistance(g: GraphResult, root: string): Map<string, number> {
  const adj = adjacency(g);
  const dist = new Map<string, number>([[root, 0]]);
  const queue = [root];
  while (queue.length > 0) {
    const v = queue.shift()!;
    for (const w of adj.get(v) ?? []) {
      if (!dist.has(w)) {
        dist.set(w, dist.get(v)! + 1);
        queue.push(w);
      }
    }
  }
  return dist;
}
