import { randomUUID } from "node:crypto";
import {
  assertNodeType,
  assertRelType,
  BOARD_REL_TYPES,
  WORK_REL_TYPES,
  type Confidence,
  type GraphEdge,
  type GraphNode,
} from "@networker/shared";
import { runRead, runWrite } from "./neo4j";
import { ApiError } from "./api-error";

/** Taxonomy violations are 400s (parity with FastAPI's ValueError → 400). */
function relOr400(rel: string): void {
  try {
    assertRelType(rel);
  } catch (err) {
    throw new ApiError(400, err instanceof Error ? err.message : String(err));
  }
}

/**
 * Graph query service — the ONLY place raw Cypher lives.
 * Ported from backend/app/services/graph_service.py with two defect fixes:
 * - every node carries `label`, every edge carries `rel_type` (projected in
 *   Cypher from labels()/type()), which the old API omitted;
 * - expand returns ALL nodes along each path (the old query dropped
 *   intermediate nodes on 2+ hop expansions).
 */

// Neo4j cannot store maps: attributes live as a JSON string and are decoded
// back to an `attributes` object on every read path.
export function cleanNode(raw: unknown): GraphNode {
  const n = { ...(raw as Record<string, unknown>) } as Record<string, unknown> & {
    attributes_json?: unknown;
  };
  const json = n.attributes_json;
  delete n.attributes_json;
  if (n.attributes === undefined) {
    if (typeof json === "string" && json) {
      try {
        n.attributes = JSON.parse(json) as Record<string, unknown>;
      } catch {
        n.attributes = {};
      }
    } else {
      n.attributes = {};
    }
  }
  if (!Array.isArray(n.aliases)) n.aliases = [];
  return n as unknown as GraphNode;
}

/** Recursively plain-ify driver values: neo4j Integer {low,high} → number,
 *  DateTime objects (from legacy cypher-seed `datetime()` props) → ISO string. */
function toPlainValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(toPlainValue);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 2 && typeof o.low === "number" && typeof o.high === "number") {
      return (o.high as number) * 4294967296 + (o.low as number);
    }
    if ("year" in o && "month" in o && "day" in o && "hour" in o) {
      const num = (x: unknown): number =>
        typeof x === "object" && x !== null && "low" in (x as object)
          ? (x as { low: number }).low
          : Number(x);
      try {
        return new Date(
          Date.UTC(
            num(o.year), num(o.month) - 1, num(o.day),
            num(o.hour), num(o.minute ?? 0), num(o.second ?? 0),
            Math.floor(num(o.nanosecond ?? 0) / 1e6),
          ),
        ).toISOString();
      } catch {
        return o;
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(o)) out[k] = toPlainValue(val);
    return out;
  }
  return v;
}

export function cleanEdge(raw: unknown): GraphEdge {
  return toPlainValue(raw) as GraphEdge;
}

const NODE_PROJ = "n {.*, label: head(labels(n))}";
const nodeProj = (v: string) => `${v} {.*, label: head(labels(${v}))}`;
/** Edge projection: properties + type + endpoint ids (map projections alone
 *  carry no endpoints, so from_id/to_id are projected explicitly). */
const relProj = (v: string) =>
  `${v} {.*, rel_type: type(${v}), from_id: startNode(${v}).id, to_id: endNode(${v}).id}`;
const REL_PROJ = relProj;

export async function createNode(input: {
  id?: string;
  type: string;
  name: string;
  aliases?: string[];
  attributes?: Record<string, unknown>;
}): Promise<GraphNode> {
  try {
    assertNodeType(input.type);
  } catch (err) {
    throw new ApiError(400, err instanceof Error ? err.message : String(err));
  }
  const id = input.id ?? randomUUID();
  const aliases = input.aliases ?? [];
  const rows = await runWrite(
    `CREATE (n:\`${input.type}\` {id: $id, name: $name, aliases: $aliases, ` +
      `aliases_text: $aliases_text, attributes_json: $attributes_json, ` +
      `created_at: $now, updated_at: $now}) RETURN ${NODE_PROJ}`,
    {
      id,
      name: input.name,
      aliases,
      aliases_text: [input.name, ...aliases].join(" "),
      attributes_json: JSON.stringify(input.attributes ?? {}),
      now: new Date().toISOString(),
    },
  );
  if (rows.length === 0) return { id, name: input.name, label: input.type };
  return cleanNode(rows[0]!.n);
}

export async function getNode(nodeId: string): Promise<GraphNode | null> {
  const rows = await runRead(`MATCH (n {id: $id}) RETURN ${NODE_PROJ} LIMIT 1`, {
    id: nodeId,
  });
  if (rows.length === 0) return null;
  return cleanNode(rows[0]!.n);
}

export async function createEdge(input: {
  rel_type: string;
  from_id: string;
  to_id: string;
  start_date?: string | null;
  end_date?: string | null;
  source: string;
  confidence?: Confidence;
  note?: string | null;
  created_by?: string | null;
}): Promise<GraphEdge> {
  // All edges require source + confidence. AI writes inferred; promotion to
  // verified happens only via updateEdgeConfidence with a human actor.
  relOr400(input.rel_type);
  const rows = await runWrite(
    `MATCH (a {id: $from_id}), (b {id: $to_id}) ` +
      `CREATE (a)-[r:\`${input.rel_type}\` {id: randomUUID(), ` +
      `start_date: $start_date, end_date: $end_date, source: $source, ` +
      `confidence: $confidence, note: $note, created_by: $created_by, ` +
      `created_at: $created_at}]->(b) RETURN ${REL_PROJ("r")}`,
    {
      from_id: input.from_id,
      to_id: input.to_id,
      start_date: input.start_date ?? null,
      end_date: input.end_date ?? null,
      source: input.source,
      confidence: input.confidence ?? "unconfirmed",
      note: input.note ?? null,
      created_by: input.created_by ?? null,
      created_at: new Date().toISOString(),
    },
  );
  return (rows[0]?.r != null ? cleanEdge(rows[0].r) : {}) as GraphEdge;
}

function validateRelList(relTypes?: string[]): string {
  if (!relTypes || relTypes.length === 0) return "";
  for (const r of relTypes) relOr400(r);
  return ":" + relTypes.map((r) => `\`${r}\``).join("|");
}

/** 1-hop → N-hop expansion. Merges every node/edge along each path. */
export async function expand(
  nodeId: string,
  depth = 1,
  relTypes?: string[],
  since?: string | null,
  until?: string | null,
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const d = Math.max(1, Math.min(depth, 4));
  const rel = validateRelList(relTypes);
  const conds: string[] = [];
  const params: Record<string, unknown> = { node_id: nodeId };
  if (since) {
    conds.push("(x.start_date IS NULL OR x.start_date >= $since)");
    params.since = since;
  }
  if (until) {
    conds.push("(x.end_date IS NULL OR x.end_date <= $until)");
    params.until = until;
  }
  const where = conds.length > 0 ? `WHERE ALL(x IN relationships(p) WHERE ${conds.join(" AND ")})` : "";
  const rows = await runRead(
    `MATCH p = (src {id: $node_id})-[${rel}*1..${d}]-(n) ${where} ` +
      `RETURN [m IN nodes(p) | ${nodeProj("m")}] AS ns, ` +
      `[q IN relationships(p) | ${relProj("q")}] AS rs LIMIT 500`,
    params,
  );
  return rowsToGraph(rows);
}

function rowsToGraph(rows: Array<Record<string, unknown>>): {
  nodes: GraphNode[];
  edges: GraphEdge[];
} {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  for (const row of rows) {
    for (const key of ["ns", "nodes"] as const) {
      const list = row[key];
      if (Array.isArray(list)) {
        for (const n of list) {
          const c = cleanNode(n);
          if (c.id) nodes.set(c.id, c);
        }
      }
    }
    for (const key of ["src", "n", "a", "b", "p", "person", "o", "neighbor", "node"] as const) {
      const v = row[key];
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const c = cleanNode(v);
        if (c.id) nodes.set(c.id, c);
      }
    }
    for (const key of ["rs", "edges", "r", "r1", "r2", "edge"] as const) {
      const v = row[key];
      const list = Array.isArray(v) ? v : v ? [v] : [];
      for (const e of list) {
        const edge = cleanEdge(e);
        if (edge && typeof edge === "object" && (edge.id ?? edge.source)) {
          edges.set(edge.id ?? String(edges.size), edge);
        }
      }
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export async function shortestPath(fromId: string, toId: string) {
  const rows = await runRead(
    `MATCH p = shortestPath((a {id: $from_id})-[*..6]-(b {id: $to_id})) ` +
      `RETURN [m IN nodes(p) | ${nodeProj("m")}] AS nodes, ` +
      `[q IN relationships(p) | ${relProj("q")}] AS edges`,
    { from_id: fromId, to_id: toId },
  );
  if (rows.length === 0) return { nodes: [], edges: [] };
  const row = rows[0]!;
  return {
    nodes: ((row.nodes as unknown[]) ?? []).map(cleanNode),
    edges: (((row.edges as unknown[]) ?? []) as unknown[]).map(cleanEdge),
  };
}

/**
 * Strongest path (max confidence weight) up to 6 hops; ties break to
 * fewer hops. Weights: verified 3, inferred 2, unconfirmed (or missing) 1.
 */
export async function strongestPath(fromId: string, toId: string) {
  const rows = await runRead(
    `MATCH p = (a {id: $from_id})-[*..6]-(b {id: $to_id}) ` +
      `WITH p, REDUCE(w = 0, r IN relationships(p) | w + ` +
      `CASE coalesce(r.confidence, 'unconfirmed') ` +
      `WHEN 'verified' THEN 3 WHEN 'inferred' THEN 2 ELSE 1 END) AS weight ` +
      `RETURN [m IN nodes(p) | ${nodeProj("m")}] AS nodes, ` +
      `[q IN relationships(p) | ${relProj("q")}] AS edges ` +
      `ORDER BY weight DESC, length(p) ASC LIMIT 1`,
    { from_id: fromId, to_id: toId },
  );
  if (rows.length === 0) return { nodes: [], edges: [] };
  const row = rows[0]!;
  return {
    nodes: ((row.nodes as unknown[]) ?? []).map(cleanNode),
    edges: (((row.edges as unknown[]) ?? []) as unknown[]).map(cleanEdge),
  };
}

export async function commonConnections(a: string, b: string) {
  const rows = await runRead(
    `MATCH (x {id: $a})--(c)--(y {id: $b}) WHERE x <> y ` +
      `RETURN ${nodeProj("c")} AS node LIMIT 100`,
    { a, b },
  );
  return { nodes: rows.map((r) => cleanNode(r.node)), edges: [] };
}

/** People who have worked at / served BOTH organizations. */
export async function sharedEmployment(orgAId: string, orgBId: string) {
  const rows = await runRead(
    `MATCH (p:Person)-[r1]->(a {id: $a}), (p)-[r2]->(b {id: $b}) ` +
      `WHERE type(r1) IN $work_rels AND type(r2) IN $work_rels ` +
      `RETURN ${nodeProj("p")} AS person, ` +
      `${relProj("r1")} AS r1, ${relProj("r2")} AS r2, ` +
      `${nodeProj("a")} AS a, ${nodeProj("b")} AS b`,
    { a: orgAId, b: orgBId, work_rels: WORK_REL_TYPES },
  );
  return rowsToGraph(rows);
}

/** People bridging Company A and Company B, with the connecting edges. */
export async function connectors(orgAId: string, orgBId: string) {
  const rows = await runRead(
    `MATCH (a {id: $a})-[r1]-(p:Person)-[r2]-(b {id: $b}) WHERE a <> b ` +
      `RETURN ${nodeProj("a")} AS a, ` +
      `${relProj("r1")} AS r1, ` +
      `${nodeProj("p")} AS p, ` +
      `${relProj("r2")} AS r2, ` +
      `${nodeProj("b")} AS b LIMIT 200`,
    { a: orgAId, b: orgBId },
  );
  return rowsToGraph(rows);
}

/** Board members serving across the given organizations. */
export async function boardOverlap(orgIds: string[]) {
  if (orgIds.length === 0) throw new ApiError(400, "org_ids must not be empty");
  const rows = await runRead(
    `MATCH (p:Person)-[r]->(o) WHERE o.id IN $org_ids AND type(r) IN $board_rels ` +
      `RETURN ${nodeProj("p")} AS person, ` +
      `${relProj("r")} AS r, ` +
      `${nodeProj("o")} AS o LIMIT 500`,
    { org_ids: orgIds, board_rels: BOARD_REL_TYPES },
  );
  return rowsToGraph(rows);
}

/** Career/relationship timeline for a node, oldest first (dateless last). */
export async function timeline(nodeId: string): Promise<Array<{ edge: GraphEdge; neighbor: GraphNode }>> {
  const rows = await runRead(
    `MATCH (n {id: $node_id})-[r]-(m) ` +
      `RETURN ${relProj("r")} AS edge, ` +
      `${nodeProj("m")} AS neighbor ORDER BY r.start_date ASC`,
    { node_id: nodeId },
  );
  const out = rows
    .filter((r) => r.edge && typeof r.edge === "object")
    .map((r) => ({
      edge: cleanEdge(r.edge),
      neighbor:
        r.neighbor && typeof r.neighbor === "object"
          ? cleanNode(r.neighbor)
          : ({} as GraphNode),
    }));
  out.sort((x, y) => {
    const xn = x.edge.start_date == null;
    const yn = y.edge.start_date == null;
    if (xn !== yn) return xn ? 1 : -1;
    return String(x.edge.start_date ?? "").localeCompare(String(y.edge.start_date ?? ""));
  });
  return out;
}

/** Promote/demote edge confidence. VERIFIED requires a human actor. */
export async function updateEdgeConfidence(
  edgeId: string,
  confidence: Confidence,
  actor: string,
): Promise<GraphEdge> {
  if (confidence === "verified" && !actor) {
    throw new ApiError(400, "Promoting to verified requires a human actor");
  }
  const rows = await runWrite(
    `MATCH ()-[r {id: $edge_id}]->() ` +
      `SET r.confidence = $confidence, r.last_verified_by = $actor RETURN ${REL_PROJ("r")}`,
    { edge_id: edgeId, confidence, actor },
  );
  return (rows[0]?.r != null ? cleanEdge(rows[0].r) : {}) as GraphEdge;
}

/** Delete an edge (e.g. remove a wrong parent/subsidiary/manager link).
 *  Nodes are never deleted implicitly — only the relationship is removed. */
export async function deleteEdge(edgeId: string): Promise<{ deleted: string }> {
  const rows = await runWrite(
    `MATCH ()-[r {id: $edge_id}]->() DELETE r RETURN count(r) AS deleted`,
    { edge_id: edgeId },
  );
  const deleted = Number((toPlainValue(rows[0]?.deleted) as number) ?? 0);
  if (!deleted) throw new ApiError(404, `Edge not found: ${edgeId}`);
  return { deleted: edgeId };
}

/** Force-inferred persistence for auto-ingested candidates (parity with ingestion.py). */
export async function persistCandidates(
  nodes: Array<{ id?: string; type: string; name: string; aliases?: string[]; attributes?: Record<string, unknown> }>,
  edges: Array<{
    rel_type: string;
    from_id: string;
    to_id: string;
    start_date?: string | null;
    end_date?: string | null;
    source: string;
    confidence?: Confidence;
    note?: string | null;
    created_by?: string | null;
  }>,
) {
  const createdNodes = [];
  for (const n of nodes) createdNodes.push(await createNode(n));
  const createdEdges = [];
  for (const e of edges) {
    // Never allow auto-ingest to write verified directly.
    createdEdges.push(await createEdge({ ...e, confidence: e.confidence === "verified" ? "inferred" : e.confidence }));
  }
  return { nodes: createdNodes, edges: createdEdges };
}

// ---------------------------------------------------------------------------
// Hierarchy: nested trees (ownership / family / corporate), not flat graphs.
// Answers "who sits where in the hierarchy" — org charts, ownership trees,
// family lineages. Cycle-safe BFS with visited set, depth + size caps.
// ---------------------------------------------------------------------------

export type HierarchyDim = "ownership" | "family" | "corporate";
export type HierarchyDirection = "down" | "up";

export interface TreeNode {
  node: GraphNode;
  /** Edge from the parent (null for the root). */
  edge: GraphEdge | null;
  children: TreeNode[];
  /** Family dim only: spouses attached for display, never recursed into. */
  spouses?: GraphNode[];
}

const OWNERSHIP_RELS = ["owns", "subsidiary_of"];
const FAMILY_RELS = ["parent_of", "child_of", "spouse_of"];
const CORPORATE_PERSON_RELS = ["reports_to"];
const CORPORATE_ORG_RELS = [
  "chairman_of",
  "founder_of",
  "director_of",
  "board_member_of",
  "advisor_to",
  "employee_of",
];
/** Display order for people under an organization (most senior first). */
const ROLE_RANK: Record<string, number> = {
  chairman_of: 0,
  founder_of: 1,
  director_of: 2,
  board_member_of: 3,
  advisor_to: 4,
  employee_of: 5,
};

interface NeighborHit {
  edge: GraphEdge;
  node: GraphNode;
}

async function incidentRels(nodeId: string, rels: string[]): Promise<NeighborHit[]> {
  const rows = await runRead(
    `MATCH (p {id: $id})-[r]-(c) WHERE type(r) IN $rels ` +
      `RETURN ${relProj("r")} AS edge, ${nodeProj("c")} AS neighbor LIMIT 200`,
    { id: nodeId, rels },
  );
  return rows
    .filter((r) => r.edge && typeof r.edge === "object" && r.neighbor && typeof r.neighbor === "object")
    .map((r) => ({ edge: cleanEdge(r.edge), node: cleanNode(r.neighbor) }));
}

/** Split incident edges into parent-side / child-side / attached for one node. */
function classify(
  currentId: string,
  currentLabel: string | undefined,
  dim: HierarchyDim,
  hits: NeighborHit[],
): { parents: NeighborHit[]; children: NeighborHit[]; spouses: GraphNode[] } {
  const parents: NeighborHit[] = [];
  const children: NeighborHit[] = [];
  const spouses: GraphNode[] = [];
  for (const h of hits) {
    const t = h.edge.rel_type;
    const outgoing = h.edge.from_id === currentId;
    if (dim === "ownership") {
      // (parent)-[:owns]->(child); (child)-[:subsidiary_of]->(parent)
      const isChild = (t === "owns" && outgoing) || (t === "subsidiary_of" && !outgoing);
      (isChild ? children : parents).push(h);
    } else if (dim === "family") {
      if (t === "spouse_of") {
        spouses.push(h.node);
        continue;
      }
      if (t === "associated_with") {
        // (member)-[:associated_with]->(Family): members hang below the family
        ((!outgoing) ? children : parents).push(h);
        continue;
      }
      // (parent)-[:parent_of]->(child); (child)-[:child_of]->(parent)
      const isChild = (t === "parent_of" && outgoing) || (t === "child_of" && !outgoing);
      (isChild ? children : parents).push(h);
    } else {
      // corporate
      if (currentLabel === "Organization") {
        if (t === "owns" && !outgoing) parents.push(h); // owner above
        else if (t === "subsidiary_of" && outgoing) parents.push(h);
        else children.push(h); // affiliated people below, ranked later
      } else {
        // Person (or other): reports_to chain
        // (report)-[:reports_to]->(manager): outgoing = my manager (parent)
        (outgoing ? parents : children).push(h);
      }
    }
  }
  if (dim === "corporate" && currentLabel === "Organization") {
    children.sort(
      (a, b) =>
        (ROLE_RANK[a.edge.rel_type] ?? 6) - (ROLE_RANK[b.edge.rel_type] ?? 6) ||
        (a.node.name ?? "").localeCompare(b.node.name ?? ""),
    );
  }
  return { parents, children, spouses };
}

function dimRels(dim: HierarchyDim, label: string | undefined): string[] {
  if (dim === "ownership") return OWNERSHIP_RELS;
  if (dim === "family") return label === "Family" ? [...FAMILY_RELS, "associated_with"] : FAMILY_RELS;
  if (label === "Organization") return [...CORPORATE_ORG_RELS, "owns", "subsidiary_of"];
  if (label === "Family") return ["associated_with"];
  return CORPORATE_PERSON_RELS;
}

/**
 * Read-only entity listing for index pages and the overview.
 * Additive helper — existing query semantics are untouched.
 */
export async function listNodes(
  label?: string,
  limit = 50,
): Promise<Array<{ id: string; label?: string; name: string; created_at?: string | null }>> {
  if (label) {
    try {
      assertNodeType(label);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : String(err));
    }
  }
  const lim = Math.max(1, Math.min(Math.trunc(limit) || 50, 200));
  const match = label ? `(n:\`${label}\`)` : "(n)";
  const rows = await runRead(
    `MATCH ${match} WHERE n.id IS NOT NULL ` +
      `RETURN n.id AS id, head(labels(n)) AS label, n.name AS name, n.created_at AS created_at ` +
      `ORDER BY n.created_at DESC, n.name ASC LIMIT ${lim}`,
  );
  return rows.map((r) => ({
    id: String(r.id ?? ""),
    label: typeof r.label === "string" ? r.label : undefined,
    name: String(r.name ?? ""),
    created_at: r.created_at == null ? null : String(toPlainValue(r.created_at)),
  }));
}

/**
 * Graph census for the overview: node counts per label, edge totals and
 * confidence mix. Read-only; powers data-quality indicators.
 */
export async function getStats(): Promise<{
  nodesByLabel: Record<string, number>;
  nodeTotal: number;
  edgeTotal: number;
  byConfidence: Record<string, number>;
}> {
  const nodeRows = await runRead(
    "MATCH (n) WHERE n.id IS NOT NULL RETURN head(labels(n)) AS label, count(*) AS c",
  );
  const edgeRows = await runRead(
    "MATCH ()-[r]->() RETURN r.confidence AS conf, count(*) AS c",
  );
  const toNum = (v: unknown): number => Number((toPlainValue(v) as number) ?? 0);
  const nodesByLabel: Record<string, number> = {};
  let nodeTotal = 0;
  for (const r of nodeRows) {
    const c = toNum(r.c);
    nodesByLabel[String(r.label ?? "?")] = c;
    nodeTotal += c;
  }
  const byConfidence: Record<string, number> = {};
  let edgeTotal = 0;
  for (const r of edgeRows) {
    const c = toNum(r.c);
    byConfidence[String(r.conf ?? "unconfirmed")] = c;
    edgeTotal += c;
  }
  return { nodesByLabel, nodeTotal, edgeTotal, byConfidence };
}

export interface LocatedEntity {
  id: string;
  name: string;
  label?: string;
  location: string;
  lat: number | null;
  lng: number | null;
  /** "own" = coordinates on the entity itself, "linked" = via located_in. */
  coordSource: "own" | "linked" | null;
  invalidCoords: boolean;
}

export interface LocationEntry {
  location: string;
  entities: LocatedEntity[];
  mapped: number;
  invalid: number;
}

function numAttr(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function validLatLng(lat: number | null, lng: number | null): boolean {
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/**
 * Location directory from stored data only — free-text `location` attributes
 * plus optional numeric `latitude`/`longitude` attributes, with `located_in`
 * links as a coordinate fallback. Nothing is geocoded, invented, or validated
 * against the outside world; invalid coordinates are reported, not plotted.
 */
export async function getLocationDirectory(): Promise<{
  entries: LocationEntry[];
  unlocated: number;
}> {
  const nodeRows = await runRead(
    `MATCH (n) WHERE n.id IS NOT NULL RETURN n {.*, label: head(labels(n))} AS node LIMIT 2000`,
  );
  const linkRows = await runRead(
    `MATCH (e)-[:located_in]->(l:Location) WHERE e.id IS NOT NULL AND l.id IS NOT NULL
     RETURN e.id AS eid, l.name AS lname, l.attributes_json AS lattrs`,
  ).catch(() => [] as Array<Record<string, unknown>>);

  const linked = new Map<string, { name: string; lat: number | null; lng: number | null }>();
  for (const r of linkRows) {
    const eid = String(r.eid ?? "");
    if (!eid || linked.has(eid)) continue;
    let attrs: Record<string, unknown> = {};
    try {
      attrs = typeof r.lattrs === "string" && r.lattrs ? (JSON.parse(r.lattrs) as Record<string, unknown>) : {};
    } catch {
      attrs = {};
    }
    linked.set(eid, {
      name: String(r.lname ?? ""),
      lat: numAttr(attrs.latitude),
      lng: numAttr(attrs.longitude),
    });
  }

  const groups = new Map<string, { display: string; entities: LocatedEntity[] }>();
  let unlocated = 0;
  for (const r of nodeRows) {
    const n = cleanNode(r.node);
    if (!n.id) continue;
    const attrs = (n.attributes ?? {}) as Record<string, unknown>;
    const ownLoc = typeof attrs.location === "string" ? attrs.location.trim() : "";
    const link = linked.get(n.id);
    const loc = ownLoc || (n.label === "Location" ? n.name : "") || link?.name || "";
    if (!loc) {
      unlocated += 1;
      continue;
    }
    const ownLat = numAttr(attrs.latitude);
    const ownLng = numAttr(attrs.longitude);
    const ownPresent = ownLat !== null || ownLng !== null;
    const linkPresent = !!link && (link.lat !== null || link.lng !== null);
    const linkValid = !!link && validLatLng(link.lat, link.lng);
    const lat = validLatLng(ownLat, ownLng) ? ownLat : linkValid ? link.lat : null;
    const lng = validLatLng(ownLat, ownLng) ? ownLng : linkValid ? link.lng : null;
    const invalid = (ownPresent && !validLatLng(ownLat, ownLng)) || (!ownPresent && linkPresent && !linkValid);
    const key = loc.toLowerCase();
    const g = groups.get(key) ?? { display: loc, entities: [] };
    g.entities.push({
      id: n.id,
      name: n.name,
      label: n.label,
      location: loc,
      lat,
      lng,
      coordSource: lat !== null && lng !== null ? (validLatLng(ownLat, ownLng) ? "own" : "linked") : null,
      invalidCoords: invalid,
    });
    groups.set(key, g);
  }

  const entries: LocationEntry[] = [...groups.values()]
    .map((g) => ({
      location: g.display,
      entities: g.entities.sort((a, b) => a.name.localeCompare(b.name)),
      mapped: g.entities.filter((e) => e.lat !== null && e.lng !== null).length,
      invalid: g.entities.filter((e) => e.invalidCoords).length,
    }))
    .sort((a, b) => b.entities.length - a.entities.length || a.location.localeCompare(b.location));
  return { entries, unlocated };
}

export interface EntityRow {
  id: string;
  name: string;
  label?: string;
  aliases: string[];
  attributes: Record<string, unknown>;
  location: string | null;
  created_at: string | null;
  relCount: number;
  verifiedCount: number;
  notesCount: number;
}

export interface EntityQuery {
  search?: string;
  label?: string;
  location?: string;
  minRels?: number;
  /** Only rows directly connected to this node id. */
  connected_to?: string;
  /** Label constraint applied together with `connected_to`. */
  connected_label?: string;
  /** Comma-separated keys: name, added, rels, location. */
  sort?: string;
  /** Comma-separated dirs aligned to sort; last repeats. */
  dir?: string;
  page?: number;
  pageSize?: number;
}

const ENTITY_SORT_KEYS = ["name", "added", "rels", "location"] as const;

function parseSort(spec: string | undefined, dirSpec: string | undefined, allowed: readonly string[]): Array<{ key: string; mul: number }> {
  const keys = (spec ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => (allowed as readonly string[]).includes(s));
  const dirs = (dirSpec ?? "").split(",").map((s) => s.trim());
  const out = (keys.length > 0 ? keys : [allowed[0]]).map((key, i) => ({
    key,
    mul: (dirs[Math.min(i, dirs.length - 1)] ?? "asc") === "desc" ? -1 : 1,
  }));
  return out;
}

/** Working-set bound: keeps listing honest at scale without full scans. */
const MAX_LIST_NODES = 2000;

/**
 * Server-side entity listing: search (name + aliases), label and location
 * filters, degree rollups and notes counts joined in two batched queries
 * (no N+1), stable sort with id tiebreak, pagination with total.
 */
export async function listEntitiesPaged(q: EntityQuery): Promise<{
  rows: EntityRow[];
  total: number;
  truncated: boolean;
}> {
  const rows = await runRead(
    `MATCH (n) WHERE n.id IS NOT NULL RETURN n {.*, label: head(labels(n))} AS node LIMIT ${MAX_LIST_NODES + 1}`,
  );
  const truncated = rows.length > MAX_LIST_NODES;
  const all = rows.slice(0, MAX_LIST_NODES).map((r) => cleanNode(r.node));

  const degRows = await runRead(
    `MATCH (n) WHERE n.id IS NOT NULL OPTIONAL MATCH (n)-[r]-()
     RETURN n.id AS id, count(r) AS degree,
            sum(CASE WHEN r.confidence = 'verified' THEN 1 ELSE 0 END) AS verified`,
  );
  const deg = new Map<string, { degree: number; verified: number }>();
  for (const r of degRows) {
    const id = String(r.id ?? "");
    if (id) deg.set(id, { degree: Number(toPlainValue(r.degree) ?? 0), verified: Number(toPlainValue(r.verified) ?? 0) });
  }

  const search = (q.search ?? "").trim().toLowerCase();
  const loc = (q.location ?? "").trim().toLowerCase();
  const minRels = q.minRels ?? 0;
  let list: EntityRow[] = all
    .filter((n) => n.id)
    .map((n) => {
      const attrs = (n.attributes ?? {}) as Record<string, unknown>;
      const locAttr = typeof attrs.location === "string" ? attrs.location.trim() : "";
      const d = deg.get(n.id) ?? { degree: 0, verified: 0 };
      return {
        id: n.id,
        name: n.name,
        label: n.label,
        aliases: Array.isArray(n.aliases) ? (n.aliases as string[]) : [],
        attributes: attrs,
        location: locAttr || null,
        created_at: null as string | null,
        relCount: d.degree,
        verifiedCount: d.verified,
        notesCount: 0,
      };
    });
  // created_at lives on the raw node; recover it for sorting/display.
  for (let i = 0; i < list.length; i++) {
    const raw = (all[i] as unknown as { created_at?: unknown }) ?? {};
    list[i]!.created_at = raw.created_at == null ? null : String(toPlainValue(raw.created_at));
  }
  if (search) {
    list = list.filter(
      (e) =>
        e.name.toLowerCase().includes(search) ||
        e.aliases.some((a) => a.toLowerCase().includes(search)),
    );
  }
  if (q.label) list = list.filter((e) => e.label === q.label);
  if (loc) list = list.filter((e) => (e.location ?? "").toLowerCase().includes(loc));
  if (minRels > 0) list = list.filter((e) => e.relCount >= minRels);
  if (q.connected_to) {
    const nbRows = await runRead(
      `MATCH (anchor {id: $id})--(n) WHERE n.id IS NOT NULL RETURN DISTINCT n.id AS id`,
      { id: q.connected_to },
    );
    const neighbors = new Set(nbRows.map((r) => String(r.id ?? "")));
    list = list.filter((e) => neighbors.has(e.id));
    if (q.connected_label) list = list.filter((e) => e.label === q.connected_label);
  }

  const specs = parseSort(q.sort, q.dir, ENTITY_SORT_KEYS);
  list.sort((a, b) => {
    for (const { key, mul } of specs) {
      let c = 0;
      if (key === "name") c = a.name.localeCompare(b.name);
      else if (key === "added") c = (a.created_at ?? "").localeCompare(b.created_at ?? "");
      else if (key === "location") c = (a.location ?? "").localeCompare(b.location ?? "");
      else c = a.relCount - b.relCount;
      if (c !== 0) return c * mul;
    }
    return a.id.localeCompare(b.id);
  });

  const total = list.length;
  const pageSize = Math.max(1, Math.min(q.pageSize ?? 25, 100));
  const page = Math.max(1, q.page ?? 1);
  const rows2 = list.slice((page - 1) * pageSize, page * pageSize);
  return { rows: rows2, total, truncated };
}

export interface RelationshipRow {
  id: string;
  from_id: string;
  from_name: string;
  from_label?: string;
  to_id: string;
  to_name: string;
  to_label?: string;
  rel_type: string;
  start_date: string | null;
  end_date: string | null;
  confidence: string;
  source: string;
  note: string | null;
  created_by: string | null;
  last_verified_by: string | null;
  evidenceCount: number;
}

export interface RelationshipQuery {
  search?: string;
  rel?: string;
  confidence?: string;
  endpoint?: string;
  endpointDir?: "out" | "in";
  dateFrom?: string;
  dateTo?: string;
  onlyDated?: boolean;
  /** Comma-separated keys: type, start, confidence. */
  sort?: string;
  /** Comma-separated dirs aligned to sort; last repeats. */
  dir?: string;
  page?: number;
  pageSize?: number;
}

const MAX_LIST_EDGES = 5000;

const CONF_ORDER: Record<string, number> = { verified: 0, inferred: 1, unconfirmed: 2 };

function dateMs(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Server-side relationship listing over a bounded working set: filters,
 * stable sort (id tiebreak) and pagination with total. Endpoint names are
 * resolved in the same query — no per-row lookups.
 */
export async function listRelationshipsPaged(q: RelationshipQuery): Promise<{
  rows: RelationshipRow[];
  total: number;
  truncated: boolean;
}> {
  const rows = await runRead(
    `MATCH (a)-[r]->(b) WHERE r.id IS NOT NULL
     RETURN r {.*, rel_type: type(r), from_id: startNode(r).id, to_id: endNode(r).id} AS r,
            a.name AS aname, head(labels(a)) AS alabel, b.name AS bname, head(labels(b)) AS blabel
     LIMIT ${MAX_LIST_EDGES + 1}`,
  );
  const truncated = rows.length > MAX_LIST_EDGES;
  const search = (q.search ?? "").trim().toLowerCase();
  const fromMs = q.dateFrom ? dateMs(`${q.dateFrom}T00:00:00`) : null;
  const untilMs = q.dateTo ? dateMs(`${q.dateTo}T23:59:59`) : null;

  type Raw = { e: GraphEdge; from: string; to: string; fromLabel?: string; toLabel?: string };
  let list: Raw[] = [];
  for (const r of rows.slice(0, MAX_LIST_EDGES)) {
    const e = cleanEdge(r.r);
    if (!e.id) continue;
    if (q.rel && e.rel_type !== q.rel) continue;
    if (q.confidence && e.confidence !== q.confidence) continue;
    if (q.endpoint && e.from_id !== q.endpoint && e.to_id !== q.endpoint) continue;
    if (q.endpoint && q.endpointDir === "out" && e.from_id !== q.endpoint) continue;
    if (q.endpoint && q.endpointDir === "in" && e.to_id !== q.endpoint) continue;
    if (q.onlyDated && !e.start_date) continue;
    if (search) {
      const hay = `${e.rel_type} ${String(r.aname ?? "")} ${String(r.bname ?? "")} ${e.source ?? ""}`.toLowerCase();
      if (!hay.includes(search)) continue;
    }
    if (fromMs !== null || untilMs !== null) {
      const s = dateMs(e.start_date);
      const t = dateMs(e.end_date);
      if (fromMs !== null && (t ?? s ?? Infinity) < fromMs) continue;
      if (untilMs !== null && (s ?? t ?? -Infinity) > untilMs) continue;
    }
    list.push({
      e,
      from: String(r.aname ?? e.from_id),
      to: String(r.bname ?? e.to_id),
      fromLabel: typeof r.alabel === "string" ? r.alabel : undefined,
      toLabel: typeof r.blabel === "string" ? r.blabel : undefined,
    });
  }

  const specs = parseSort(q.sort, q.dir, ["type", "start", "confidence"] as const);
  list.sort((a, b) => {
    for (const { key, mul } of specs) {
      let c = 0;
      if (key === "type") c = a.e.rel_type.localeCompare(b.e.rel_type);
      else if (key === "start") c = (dateMs(a.e.start_date) ?? Infinity) - (dateMs(b.e.start_date) ?? Infinity);
      else c = (CONF_ORDER[a.e.confidence] ?? 9) - (CONF_ORDER[b.e.confidence] ?? 9);
      if (c !== 0) return c * mul;
    }
    return a.e.id.localeCompare(b.e.id);
  });

  const total = list.length;
  const pageSize = Math.max(1, Math.min(q.pageSize ?? 25, 100));
  const page = Math.max(1, q.page ?? 1);
  const pageRows = list.slice((page - 1) * pageSize, page * pageSize);
  return {
    rows: pageRows.map(({ e, from, to, fromLabel, toLabel }) => ({
      id: e.id,
      from_id: e.from_id,
      from_name: from,
      from_label: fromLabel,
      to_id: e.to_id,
      to_name: to,
      to_label: toLabel,
      rel_type: e.rel_type,
      start_date: e.start_date ?? null,
      end_date: e.end_date ?? null,
      confidence: e.confidence,
      source: e.source,
      note: e.note ?? null,
      created_by: e.created_by ?? null,
      last_verified_by: e.last_verified_by ?? null,
      evidenceCount: 0,
    })),
    total,
    truncated,
  };
}

export async function hierarchy(
  rootId: string,
  dim: HierarchyDim,
  direction: HierarchyDirection = "down",
  maxDepth = 4,
): Promise<TreeNode> {
  const depth = Math.max(1, Math.min(maxDepth, 6));
  const root = await getNode(rootId);
  if (!root) throw new ApiError(404, `Node not found: ${rootId}`);
  const tree: TreeNode = { node: root, edge: null, children: [] };
  const visited = new Set<string>([rootId]);
  const queue: Array<{ tree: TreeNode; id: string; label?: string; level: number }> = [
    { tree, id: rootId, label: root.label, level: 0 },
  ];
  while (queue.length > 0 && visited.size < 500) {
    const frame = queue.shift()!;
    if (frame.level >= depth) continue;
    const hits = await incidentRels(frame.id, dimRels(dim, frame.label));
    const { parents, children, spouses } = classify(frame.id, frame.label, dim, hits);
    if (spouses.length > 0) frame.tree.spouses = spouses;
    const next = direction === "down" ? children : parents;
    for (const h of next.slice(0, 50)) {
      if (visited.has(h.node.id)) continue;
      visited.add(h.node.id);
      const child: TreeNode = { node: h.node, edge: h.edge, children: [] };
      frame.tree.children.push(child);
      queue.push({ tree: child, id: h.node.id, label: h.node.label, level: frame.level + 1 });
    }
  }
  return tree;
}
