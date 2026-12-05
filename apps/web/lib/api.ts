import type { Confidence, GraphEdge, GraphNode, GraphResult, NodeType } from "@networker/shared";

export type { Confidence, GraphEdge, GraphNode, GraphResult };

export interface TimelineItem {
  edge: GraphEdge;
  neighbor: GraphNode;
}

export interface TreeNode {
  node: GraphNode;
  edge: GraphEdge | null;
  children: TreeNode[];
  spouses?: GraphNode[];
}

export interface Insight {
  headline: string;
  facts: { text: string; edge_ids: string[] }[];
  inferences: { kind: string; text: string; edge_ids: string[] }[];
  citations: string[];
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `${res.status} ${path}`);
  }
  return res.json() as Promise<T>;
}

const get = <T,>(path: string): Promise<T> => req<T>(path);

function post<T>(path: string, body: unknown): Promise<T> {
  return req<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch<T>(path: string, body: unknown): Promise<T> {
  return req<T>(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function del<T>(path: string): Promise<T> {
  return req<T>(path, { method: "DELETE" });
}

export interface Note {
  id: string;
  node_id: string;
  body: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EntityListItem {
  id: string;
  label?: string;
  name: string;
  created_at: string | null;
}

export interface Stats {
  nodesByLabel: Record<string, number>;
  nodeTotal: number;
  edgeTotal: number;
  byConfidence: Record<string, number>;
  evidenceCount: number;
  notesCount: number;
  neo4j_error: string | null;
}

export interface ActivityItem {
  id: string;
  title: string;
  node_id: string | null;
  kind: "evidence" | "note";
  created_at: string;
}

export interface LocatedEntity {
  id: string;
  name: string;
  label?: string;
  location: string;
  lat: number | null;
  lng: number | null;
  coordSource: "own" | "linked" | null;
  invalidCoords: boolean;
}

export interface LocationEntry {
  location: string;
  entities: LocatedEntity[];
  mapped: number;
  invalid: number;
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

export interface SearchHit {
  id: string;
  label: string;
  name: string;
  score: number;
  fuzzy?: boolean;
}

export const api = {
  search: (q: string, limit = 20) =>
    get<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  expand: (id: string, depth = 1, rel: string[] = [], since = "", until = "") => {
    const params = new URLSearchParams({ depth: String(depth) });
    rel.forEach((r) => params.append("rel", r));
    if (since) params.set("since", since);
    if (until) params.set("until", until);
    return get<GraphResult>(`/api/graph/node/${id}/expand?${params.toString()}`);
  },
  path: (from: string, to: string, mode: "shortest" | "strongest" = "shortest") =>
    get<GraphResult>(
      `/api/graph/path?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&mode=${mode}`,
    ),
  common: (a: string, b: string) =>
    get<GraphResult>(`/api/graph/common?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
  sharedEmployment: (a: string, b: string) =>
    get<GraphResult>(
      `/api/graph/shared-employment?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`,
    ),
  connectors: (a: string, b: string) =>
    get<GraphResult>(`/api/graph/connectors?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
  boardOverlap: (orgIds: string[]) => {
    const params = new URLSearchParams();
    orgIds.forEach((id) => params.append("org", id));
    return get<GraphResult>(`/api/graph/board-overlap?${params.toString()}`);
  },
  timeline: (id: string) => get<TimelineItem[]>(`/api/graph/node/${id}/timeline`),
  hierarchy: (
    root: string,
    dim: "ownership" | "family" | "corporate" = "ownership",
    direction: "down" | "up" = "down",
    depth = 4,
  ) =>
    get<TreeNode>(
      `/api/graph/hierarchy?root=${encodeURIComponent(root)}&dim=${dim}&direction=${direction}&depth=${depth}`,
    ),
  insight: (graph: GraphResult) => post<Insight>(`/api/graph/insight`, graph),
  node: (id: string) => get<GraphNode>(`/api/nodes/${id}`),
  createNode: (body: {
    type: NodeType;
    name: string;
    aliases?: string[];
    attributes?: Record<string, unknown>;
  }) => post<GraphNode>(`/api/nodes`, body),
  createEdge: (body: {
    rel_type: string;
    from_id: string;
    to_id: string;
    start_date?: string | null;
    end_date?: string | null;
    source: string;
    confidence?: "verified" | "inferred" | "unconfirmed";
    note?: string | null;
    created_by?: string | null;
  }) => post<GraphEdge>(`/api/edges`, body),
  createEvidence: (body: {
    title: string;
    source_url?: string | null;
    quote?: string | null;
    page_ref?: string | null;
    added_by?: string | null;
  }) => post<{ id: string } & Record<string, unknown>>(`/api/evidence`, body),
  evidence: (id: string) =>
    get<{
      id: string;
      title: string;
      source_url: string | null;
      quote: string | null;
      page_ref: string | null;
      created_at: string;
    }>(`/api/evidence/${encodeURIComponent(id)}`),
  searchEvidence: (q: string, limit = 10) =>
    get<
      Array<{
        id: string;
        title: string;
        source_url: string | null;
        page_ref: string | null;
        created_at: string;
      }>
    >(`/api/evidence/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  listEntities: (label?: string, limit = 50) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (label) params.set("label", label);
    return get<EntityListItem[]>(`/api/nodes/list?${params.toString()}`);
  },
  stats: () => get<Stats>(`/api/stats`),
  activity: (limit = 10) => get<ActivityItem[]>(`/api/activity?limit=${limit}`),
  locations: () =>
    get<{ entries: LocationEntry[]; unlocated: number }>(`/api/locations/directory`),
  subgraph: (ids: string[]) =>
    post<GraphResult>(`/api/graph/subgraph`, { ids }),
  entities: (
    params: Record<string, string | number | undefined> & {
      connected_to?: string;
      connected_label?: string;
    },
  ) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return get<{ rows: EntityRow[]; total: number; truncated: boolean }>(`/api/entities?${q.toString()}`);
  },
  relationships: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
    return get<{ rows: RelationshipRow[]; total: number; truncated: boolean }>(`/api/relationships?${q.toString()}`);
  },
  listNotes: (nodeId: string) =>
    get<Note[]>(`/api/nodes/${encodeURIComponent(nodeId)}/notes`),
  createNote: (nodeId: string, body: { body: string; created_by?: string | null }) =>
    post<Note>(`/api/nodes/${encodeURIComponent(nodeId)}/notes`, body),
  updateNote: (nodeId: string, noteId: string, body: { body: string }) =>
    patch<Note>(`/api/nodes/${encodeURIComponent(nodeId)}/notes/${encodeURIComponent(noteId)}`, body),
  deleteNote: (nodeId: string, noteId: string) =>
    del<{ deleted: string }>(
      `/api/nodes/${encodeURIComponent(nodeId)}/notes/${encodeURIComponent(noteId)}`,
    ),
  setConfidence: (edgeId: string, confidence: string, actor = "") =>
    req<GraphEdge>(
      `/api/edges/${edgeId}/confidence?confidence=${confidence}&actor=${encodeURIComponent(actor)}`,
      { method: "PATCH" },
    ),
  deleteEdge: (edgeId: string) =>
    req<{ deleted: string }>(`/api/edges/${edgeId}`, { method: "DELETE" }),
  register: (body: { email: string; password: string; role?: string }) =>
    post<{ id: string; email: string; role: string }>(`/api/auth/register`, body),
  login: (body: { email: string; password: string }) =>
    post<{ id: string; email: string; role: string }>(`/api/auth/login`, body),
  me: () => get<{ user: { id: string; email: string; role: string } | null }>(`/api/auth/me`),
};
