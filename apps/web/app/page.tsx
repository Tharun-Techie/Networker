"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Expand, FoldVertical, ListVideo, LocateFixed, X } from "lucide-react";
import EvidencePanel from "@/components/EvidencePanel";
import FilterPanel from "@/components/FilterPanel";
import { NODE_TYPES } from "@networker/shared";
import GraphCanvas, { type GraphControls } from "@/components/GraphCanvas";
import HierarchyTree from "@/components/HierarchyTree";
import InsightPanel from "@/components/InsightPanel";
import NodePicker from "@/components/NodePicker";
import { profileHrefFor } from "@/components/EntityIndex";
import Typeahead from "@/components/Typeahead";
import {
  api,
  type GraphEdge,
  type GraphNode,
  type GraphResult,
  type Insight,
  type SearchHit,
  type TreeNode,
} from "@/lib/api";

/** Above this many nodes the workspace refuses further expansion. */
const MAX_NODES = 300;

function mergeGraph(a: GraphResult, b: GraphResult): GraphResult {
  const nodes = new Map(a.nodes.map((n) => [n.id, n]));
  for (const n of b.nodes) nodes.set(n.id, n);
  const edges = new Map(a.edges.map((e) => [e.id, e]));
  for (const e of b.edges) edges.set(e.id, e);
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

function edgeLabel(e: GraphEdge, names: Map<string, string>): string {
  return `${names.get(e.from_id) ?? e.from_id} —[${e.rel_type}]→ ${names.get(e.to_id) ?? e.to_id}`;
}

export default function ExplorePage() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  // Loaded graph: the full exploration context. Filters derive the visible
  // subset; selection and highlight never mutate this state.
  const [loaded, setLoaded] = useState<GraphResult>({ nodes: [], edges: [] });
  const [edge, setEdge] = useState<GraphEdge | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [rel, setRel] = useState<string[]>([]);
  const [nodeTypes, setNodeTypes] = useState<string[]>([...NODE_TYPES]);
  const [depth, setDepth] = useState(1);
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [insight, setInsight] = useState<Insight | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<"graph" | "tree">("graph");
  const [treeDim, setTreeDim] = useState<"ownership" | "family" | "corporate">("ownership");
  const [treeRoot, setTreeRoot] = useState("");
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  // Expansion provenance: which expansion introduced which nodes (for collapse).
  const [expandedBy, setExpandedBy] = useState<Record<string, string[]>>({});
  const [seedIds, setSeedIds] = useState<Set<string>>(new Set());
  // Path highlight + human-readable hop list.
  const [highlight, setHighlight] = useState<{ nodes: string[]; edges: string[]; label: string; detail: string[] } | null>(null);
  const [pathTarget, setPathTarget] = useState<GraphNode | null>(null);
  const [notesCount, setNotesCount] = useState<number | null>(null);
  const controlsRef = useRef<GraphControls | null>(null);

  const visible = useMemo(() => {
    const keep = new Set(
      loaded.nodes.filter((n) => !n.label || nodeTypes.includes(n.label)).map((n) => n.id),
    );
    return {
      nodes: loaded.nodes.filter((n) => keep.has(n.id)),
      edges: loaded.edges.filter((e) => keep.has(e.from_id) && keep.has(e.to_id)),
    };
  }, [loaded, nodeTypes]);

  const names = useMemo(() => new Map(loaded.nodes.map((n) => [n.id, n.name])), [loaded]);
  const selectedNode = selectedNodeId ? (names.has(selectedNodeId) ? loaded.nodes.find((n) => n.id === selectedNodeId) ?? null : null) : null;

  const doSearch = async () => {
    setErr("");
    try {
      setHits(await api.search(q));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Search failed");
    }
  };

  const doExpand = async (id: string, accumulate: boolean) => {
    setErr("");
    try {
      if (accumulate && loaded.nodes.length >= MAX_NODES) {
        setErr(`Graph limit reached (${MAX_NODES} nodes) — collapse a branch first.`);
        return;
      }
      const before = new Set(loaded.nodes.map((n) => n.id));
      const next = await api.expand(id, depth, rel, since, until);
      if (accumulate) {
        const added = next.nodes.map((n) => n.id).filter((nid) => !before.has(nid));
        if (added.length > 0) {
          setExpandedBy((m) => ({ ...m, [id]: [...(m[id] ?? []), ...added] }));
        }
        setLoaded((g) => mergeGraph(g, next));
      } else {
        setSeedIds(new Set(next.nodes.map((n) => n.id)));
        setExpandedBy({});
        setSelectedNodeId(null);
        setEdge(null);
        setHighlight(null);
        setLoaded(next);
      }
      setInsight(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Expand failed");
    }
  };

  const collapseBranch = (id: string) => {
    const doomed = new Set((expandedBy[id] ?? []).filter((nid) => !seedIds.has(nid)));
    if (doomed.size === 0) return;
    setLoaded((g) => ({
      nodes: g.nodes.filter((n) => !doomed.has(n.id)),
      edges: g.edges.filter((e) => !doomed.has(e.from_id) && !doomed.has(e.to_id)),
    }));
    setExpandedBy((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });
    if (selectedNodeId && doomed.has(selectedNodeId)) setSelectedNodeId(null);
    if (highlight) {
      setHighlight((h) =>
        h
          ? {
              ...h,
              nodes: h.nodes.filter((nid) => !doomed.has(nid)),
              edges: h.edges.filter((eid) => !doomed.has(eid)),
            }
          : h,
      );
    }
  };

  const resetAll = () => {
    setLoaded({ nodes: [], edges: [] });
    setHits([]);
    setEdge(null);
    setSelectedNodeId(null);
    setInsight(null);
    setHighlight(null);
    setExpandedBy({});
    setSeedIds(new Set());
    setErr("");
  };

  const runPathQuery = async (kind: "path" | "common" | "connectors" | "shared", what: string) => {
    setErr("");
    if (!selectedNodeId || !pathTarget) return;
    if (selectedNodeId === pathTarget.id) {
      setErr("Pick two different nodes for a relationship query.");
      return;
    }
    try {
      const res =
        kind === "path"
          ? await api.path(selectedNodeId, pathTarget.id)
          : kind === "common"
            ? await api.common(selectedNodeId, pathTarget.id)
            : kind === "connectors"
              ? await api.connectors(selectedNodeId, pathTarget.id)
              : await api.sharedEmployment(selectedNodeId, pathTarget.id);
      setLoaded((g) => mergeGraph(g, res));
      const rNames = new Map([...loaded.nodes, ...res.nodes].map((n) => [n.id, n.name]));
      setHighlight({
        nodes: res.nodes.map((n) => n.id),
        edges: res.edges.map((e) => e.id),
        label: what,
        detail: res.edges.map((e) => edgeLabel(e, rNames)),
      });
      if (res.nodes.length === 0) setErr(`No ${what.toLowerCase()} found between these nodes.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Query failed");
    }
  };

  const doInsight = async () => {
    setErr("");
    try {
      setInsight(await api.insight(visible));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Insight failed");
    }
  };

  // Inspector: live notes count for the selected entity.
  useEffect(() => {
    setNotesCount(null);
    if (!selectedNodeId) return;
    let live = true;
    api
      .listNotes(selectedNodeId)
      .then((ns) => {
        if (live) setNotesCount(ns.length);
      })
      .catch(() => {
        if (live) setNotesCount(null);
      });
    return () => {
      live = false;
    };
  }, [selectedNodeId]);

  // Hierarchy tree for the chosen root (defaults to the first visible node).
  const effectiveRoot = treeRoot || visible.nodes[0]?.id || "";
  useEffect(() => {
    if (view !== "tree" || !effectiveRoot) {
      setTree(null);
      return;
    }
    setTreeLoading(true);
    api
      .hierarchy(effectiveRoot, treeDim, "down")
      .then(setTree)
      .catch((e) => setErr(e instanceof Error ? e.message : "Hierarchy failed"))
      .finally(() => setTreeLoading(false));
  }, [view, effectiveRoot, treeDim]);

  const selectedProfileHref = selectedNode
    ? profileHrefFor(selectedNode.label, selectedNode.id)
    : null;

  const incoming = selectedNodeId ? loaded.edges.filter((e) => e.to_id === selectedNodeId) : [];
  const outgoing = selectedNodeId ? loaded.edges.filter((e) => e.from_id === selectedNodeId) : [];

  return (
    <main className="nw-main nw-explore">
      <div className="workspace-grid">
        {/* LEFT — exploration controls */}
        <div className="side-stack">
          <div className="card">
            <h3>Find entity</h3>
            <Typeahead
              placeholder="Type to search people, companies, families…"
              fetchOptions={async (query, signal) => {
                const res = await fetch(
                  `/api/search?q=${encodeURIComponent(query)}&limit=8`,
                  { signal },
                );
                if (!res.ok) throw new Error("search failed");
                const hits = (await res.json()) as SearchHit[];
                return hits.map((h) => ({
                  id: h.id,
                  primary: h.name,
                  secondary: `match ${h.score.toFixed(2)}`,
                  badge: h.label,
                }));
              }}
              onQueryChange={setQ}
              onSelect={(opt) => doExpand(opt.id, false)}
            />
            <div className="row mt">
              <button className="btn-primary btn-sm" onClick={doSearch}>
                Search
              </button>
              <button className="btn-sm" onClick={resetAll} title="Clear graph, selection and results">
                Reset
              </button>
            </div>
            {err && <div className="err">{err}</div>}
            {hits.length > 0 && (
              <ul className="list">
                {hits.map((h) => (
                  <li key={h.id}>
                    <span className={`badge b-type-${h.label}`}>{h.label}</span>
                    <span className="grow">
                      <strong>{h.name}</strong>
                    </span>
                    <button className="btn-sm" onClick={() => doExpand(h.id, false)}>
                      Expand
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <FilterPanel
            rel={rel}
            setRel={setRel}
            depth={depth}
            setDepth={setDepth}
            since={since}
            setSince={setSince}
            until={until}
            setUntil={setUntil}
            nodeTypes={nodeTypes}
            setNodeTypes={setNodeTypes}
          />

          <div className="card">
            <h3>Relationship queries</h3>
            <p className="tiny">Run from the selected node to a target. Results merge into the graph and highlight.</p>
            <NodePicker label="Target node" value={pathTarget} onPick={setPathTarget} />
            <div className="row wrap mt">
              <button className="btn-sm" disabled={!selectedNodeId || !pathTarget} onClick={() => runPathQuery("common", "Common connections")}>
                Common
              </button>
              <button className="btn-sm" disabled={!selectedNodeId || !pathTarget} onClick={() => runPathQuery("path", "Shortest path")}>
                Path
              </button>
              <button className="btn-sm btn-primary" disabled={!selectedNodeId || !pathTarget} onClick={() => runPathQuery("connectors", "Connectors")}>
                Connectors
              </button>
              <button className="btn-sm" disabled={!selectedNodeId || !pathTarget} onClick={() => runPathQuery("shared", "Shared employment")}>
                Shared work
              </button>
            </div>
            {!selectedNodeId && <p className="tiny mt">Select a node in the graph first.</p>}
          </div>

          {visible.nodes.length > 0 && (
            <div className="card">
              <h3>Expand a degree</h3>
              <div className="row wrap">
                {visible.nodes.slice(0, 20).map((n) => (
                  <button key={n.id} className="chip" onClick={() => doExpand(n.id, true)}>
                    {n.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* CENTER — graph canvas */}
        <div className="side-stack">
          <div className="workspace-toolbar">
            <h2 className="grow" style={{ margin: 0 }}>
              Explore{" "}
              <span className="tiny">
                {visible.nodes.length} nodes · {visible.edges.length} edges
              </span>
            </h2>
            <div className="row">
              <button
                type="button"
                className="chip"
                aria-pressed={view === "graph"}
                onClick={() => setView("graph")}
              >
                Graph
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={view === "tree"}
                onClick={() => setView("tree")}
              >
                Tree
              </button>
              <button className="btn-primary btn-sm" onClick={doInsight} disabled={visible.nodes.length === 0}>
                Network insight
              </button>
            </div>
          </div>

          {view === "graph" ? (
            <div className="workspace-canvas">
              <GraphCanvas
                nodes={visible.nodes}
                edges={visible.edges}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={edge?.id ?? null}
                highlightNodeIds={highlight?.nodes ?? []}
                highlightEdgeIds={highlight?.edges ?? []}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  if (id) setEdge(null);
                }}
                onSelectEdge={(e) => {
                  setEdge(e);
                  if (e) setSelectedNodeId(null);
                }}
                onExpandNode={(id) => doExpand(id, true)}
                controlsRef={controlsRef}
              />
              <p className="tiny mt">
                Click selects · double-click expands · Esc clears · F fits the graph.
              </p>
            </div>
          ) : (
            <div className="card">
              <div className="row wrap">
                <label className="flabel">Root</label>
                <select
                  value={effectiveRoot}
                  onChange={(e) => setTreeRoot(e.target.value)}
                  style={{ font: "inherit", padding: 6, borderRadius: 6, minWidth: 200 }}
                >
                  {visible.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name} ({n.label ?? "?"})
                    </option>
                  ))}
                </select>
                {(["ownership", "family", "corporate"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="chip"
                    aria-pressed={treeDim === d}
                    onClick={() => setTreeDim(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="mt">
                {treeLoading ? (
                  <p className="empty">Loading hierarchy…</p>
                ) : !tree ? (
                  <p className="empty">Expand a node first, then inspect its hierarchy here.</p>
                ) : tree.children.length === 0 && (tree.spouses ?? []).length === 0 ? (
                  <p className="empty">
                    No {treeDim} hierarchy under {tree.node.name} — try another root or dimension.
                  </p>
                ) : (
                  <HierarchyTree tree={tree} />
                )}
              </div>
            </div>
          )}

          {insight && (
            <div className="mt">
              <InsightPanel insight={insight} />
            </div>
          )}
        </div>

        {/* RIGHT — entity inspector */}
        <div className="side-stack">
          {highlight && (
            <div className="card">
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>{highlight.label}</h3>
                <button type="button" className="btn-sm btn-ghost" onClick={() => setHighlight(null)} title="Clear highlight">
                  <X size={13} />
                </button>
              </div>
              {highlight.detail.length === 0 ? (
                <p className="empty">Nodes highlighted — no direct edges in this result.</p>
              ) : (
                <ul className="list">
                  {highlight.detail.map((d, i) => (
                    <li key={i} className="mono">{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {selectedNode ? (
            <div className="card">
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>{selectedNode.name}</h3>
                <button type="button" className="btn-sm btn-ghost" onClick={() => setSelectedNodeId(null)} title="Clear selection (Esc)">
                  <X size={13} />
                </button>
              </div>
              <p>
                <span className={`badge b-type-${selectedNode.label ?? "Concept"}`}>{selectedNode.label ?? "?"}</span>{" "}
                <span className="tiny mono">{selectedNode.id}</span>
              </p>
              {selectedNode.attributes && Object.keys(selectedNode.attributes).length > 0 && (
                <dl className="kv">
                  {Object.entries(selectedNode.attributes as Record<string, unknown>).map(([k, v]) => (
                    <div key={k} style={{ display: "contents" }}>
                      <dt>{k}</dt>
                      <dd>{String(v ?? "—")}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="row wrap mt">
                <button type="button" className="btn-sm btn-primary" onClick={() => doExpand(selectedNode.id, true)} title="Double-click also expands">
                  <Expand size={13} /> Expand
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => collapseBranch(selectedNode.id)}
                  disabled={(expandedBy[selectedNode.id] ?? []).length === 0}
                  title="Remove nodes added by expanding this entity"
                >
                  <FoldVertical size={13} /> Collapse
                </button>
                <button type="button" className="btn-sm" onClick={() => controlsRef.current?.centerOn(selectedNode.id)}>
                  <LocateFixed size={13} /> Center
                </button>
              </div>
              {selectedProfileHref ? (
                <p className="mt">
                  <Link href={selectedProfileHref}>Open full profile →</Link>
                </p>
              ) : (
                <p className="tiny mt">
                  No dedicated profile yet —{" "}
                  <Link href={`/search?q=${encodeURIComponent(selectedNode.name)}`}>view in Search</Link>.
                  {notesCount !== null && notesCount > 0 && <> · {notesCount} note{notesCount === 1 ? "" : "s"} on profile-capable entities only.</>}
                </p>
              )}

              <h4 className="mt">Outgoing · {outgoing.length}</h4>
              {outgoing.length === 0 ? (
                <p className="empty">No outgoing relationships loaded.</p>
              ) : (
                <ul className="list">
                  {outgoing.map((e) => (
                    <li key={e.id}>
                      <span className="badge b-type-Organization mono">{e.rel_type}</span>
                      <button type="button" className="btn-sm btn-ghost grow" style={{ justifyContent: "flex-start" }} onClick={() => setSelectedNodeId(e.to_id)}>
                        {names.get(e.to_id) ?? e.to_id}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <h4 className="mt">Incoming · {incoming.length}</h4>
              {incoming.length === 0 ? (
                <p className="empty">No incoming relationships loaded.</p>
              ) : (
                <ul className="list">
                  {incoming.map((e) => (
                    <li key={e.id}>
                      <span className="badge b-type-Organization mono">{e.rel_type}</span>
                      <button type="button" className="btn-sm btn-ghost grow" style={{ justifyContent: "flex-start" }} onClick={() => setSelectedNodeId(e.from_id)}>
                        {names.get(e.from_id) ?? e.from_id}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : edge ? (
            <div className="card">
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>Relationship</h3>
                <button type="button" className="btn-sm btn-ghost" onClick={() => setEdge(null)} title="Clear selection (Esc)">
                  <X size={13} />
                </button>
              </div>
              <EvidencePanel edge={edge} />
              <dl className="kv mt">
                <div style={{ display: "contents" }}>
                  <dt>Direction</dt>
                  <dd className="mono">{names.get(edge.from_id) ?? edge.from_id} → {names.get(edge.to_id) ?? edge.to_id}</dd>
                </div>
                {edge.note && (
                  <div style={{ display: "contents" }}>
                    <dt>Note</dt>
                    <dd>{edge.note}</dd>
                  </div>
                )}
                {edge.created_by && (
                  <div style={{ display: "contents" }}>
                    <dt>Added by</dt>
                    <dd>{edge.created_by}</dd>
                  </div>
                )}
              </dl>
              <div className="row wrap mt">
                <button type="button" className="btn-sm" onClick={() => setSelectedNodeId(edge.from_id)}>
                  Inspect source
                </button>
                <button type="button" className="btn-sm" onClick={() => setSelectedNodeId(edge.to_id)}>
                  Inspect target
                </button>
              </div>
            </div>
          ) : (
            <div className="card">
              <h3>Inspector</h3>
              <p className="empty">
                <ListVideo size={13} style={{ verticalAlign: -2 }} /> Select a node or relationship in the graph to inspect it here. The graph keeps its state while you investigate.
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
