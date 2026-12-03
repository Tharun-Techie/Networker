"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Expand,
  FoldVertical,
  ListTree,
  LocateFixed,
  Network,
  PanelLeft,
  PanelRight,
  Sparkles,
  Tags,
  X,
} from "lucide-react";
import FilterPanel from "@/components/FilterPanel";
import { NODE_TYPES } from "@networker/shared";
import GraphCanvas, { type GraphControls } from "@/components/GraphCanvas";
import HierarchyTree from "@/components/HierarchyTree";
import InsightPanel from "@/components/InsightPanel";
import NodePicker from "@/components/NodePicker";
import { profileHrefFor } from "@/components/EntityIndex";
import Typeahead from "@/components/Typeahead";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import {
  api,
  type GraphEdge,
  type GraphNode,
  type GraphResult,
  type Insight,
  type Note,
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

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

/** Source references: resolves evidence IDs to titles, falls back to raw IDs. */
function EvidenceRefs({ ids }: { ids: string[] }) {
  const uniq = useMemo(() => [...new Set(ids)].slice(0, 8), [ids]);
  const [titles, setTitles] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let live = true;
    setTitles({});
    if (uniq.length === 0) return;
    Promise.all(
      uniq.map((id) =>
        api
          .evidence(id)
          .then((d) => ({ id, title: d.title }))
          .catch(() => ({ id, title: null })),
      ),
    ).then((rows) => {
      if (!live) return;
      const m: Record<string, string | null> = {};
      for (const r of rows) m[r.id] = r.title;
      setTitles(m);
    });
    return () => {
      live = false;
    };
  }, [uniq]);
  if (uniq.length === 0) return <p className="empty">No linked evidence.</p>;
  return (
    <ul className="list">
      {uniq.map((id) => (
        <li key={id}>
          <span className="grow">
            {titles[id] ?? <span className="mono">{id}</span>}
            {titles[id] && <span className="tiny mono"> · {id.slice(0, 8)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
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
  const [showLabels, setShowLabels] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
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
  // Inspector notes (full list, add, delete with confirmation).
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [notesErr, setNotesErr] = useState("");
  const [draft, setDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Note | null>(null);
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
  const selectedNode = selectedNodeId
    ? (loaded.nodes.find((n) => n.id === selectedNodeId) ?? null)
    : null;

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

  // Inspector: full notes list for the selected entity.
  useEffect(() => {
    setNotes(null);
    setNotesErr("");
    setDraft("");
    if (!selectedNodeId) return;
    let live = true;
    api
      .listNotes(selectedNodeId)
      .then((ns) => {
        if (live) setNotes(ns);
      })
      .catch((e) => {
        if (live) {
          setNotes([]);
          setNotesErr(e instanceof Error ? e.message : "Notes unavailable");
        }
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

  const selectedProfileHref = selectedNode ? profileHrefFor(selectedNode.label, selectedNode.id) : null;
  const selectedAttrs = (selectedNode?.attributes ?? {}) as Record<string, unknown>;
  const incident = selectedNodeId ? loaded.edges.filter((e) => e.from_id === selectedNodeId || e.to_id === selectedNodeId) : [];
  const incoming = selectedNodeId ? loaded.edges.filter((e) => e.to_id === selectedNodeId) : [];
  const outgoing = selectedNodeId ? loaded.edges.filter((e) => e.from_id === selectedNodeId) : [];
  const verifiedCount = incident.filter((e) => e.confidence === "verified").length;
  const nodeSources = useMemo(() => [...new Set(incident.map((e) => e.source))], [incident]);

  const addNote = async () => {
    const body = draft.trim();
    if (!body || !selectedNodeId) return;
    setNotesErr("");
    try {
      const created = await api.createNote(selectedNodeId, { body });
      setNotes((ns) => [...(ns ?? []), created]);
      setDraft("");
    } catch (e) {
      setNotesErr(e instanceof Error ? e.message : "Could not save note");
    }
  };

  const confirmDeleteNote = async () => {
    if (!pendingDelete || !selectedNodeId) return;
    try {
      await api.deleteNote(selectedNodeId, pendingDelete.id);
      setNotes((ns) => (ns ?? []).filter((n) => n.id !== pendingDelete.id));
    } catch (e) {
      setNotesErr(e instanceof Error ? e.message : "Could not delete note");
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <main className="nw-main nw-explore">
      <div className={`explorer${leftOpen ? "" : " hide-left"}${rightOpen ? "" : " hide-right"}`}>
        {/* LEFT — investigation controls */}
        <aside className="explorer-panel explorer-left" aria-label="Investigation controls">
          <div className="rail-section">
            <h4>Find entity</h4>
            <Typeahead
              placeholder="Type to search people, companies…"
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
                      Open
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

          <div className="rail-section">
            <h4>Path investigation</h4>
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
            <div className="rail-section">
              <h4>Expand a degree</h4>
              <div className="row wrap">
                {visible.nodes.slice(0, 20).map((n) => (
                  <button key={n.id} className="chip" onClick={() => doExpand(n.id, true)}>
                    {n.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* CENTER — graph canvas */}
        <section className="explorer-center" aria-label="Graph canvas">
          <div className="explorer-toolbar">
            <button type="button" className="btn-sm btn-ghost" onClick={() => setLeftOpen(!leftOpen)} title={leftOpen ? "Hide controls" : "Show controls"} aria-pressed={leftOpen}>
              <PanelLeft size={15} />
            </button>
            <span className="tiny mono">
              {visible.nodes.length} nodes · {visible.edges.length} edges
              {highlight && <> · <strong>{highlight.edges.length} highlighted</strong></>}
            </span>
            <span className="grow" />
            <button type="button" className="chip" aria-pressed={view === "graph"} onClick={() => setView("graph")} title="Network graph (fully implemented)">
              <Network size={13} /> Graph
            </button>
            <button type="button" className="chip" aria-pressed={view === "tree"} onClick={() => setView("tree")} title="Hierarchy tree (ownership / family / corporate)">
              <ListTree size={13} /> Tree
            </button>
            <button type="button" className="chip" aria-pressed={showLabels} onClick={() => setShowLabels(!showLabels)} title="Relationship labels (auto-hidden above 80 edges)">
              <Tags size={13} /> Labels
            </button>
            <button className="btn-primary btn-sm" onClick={doInsight} disabled={visible.nodes.length === 0}>
              <Sparkles size={13} /> Insight
            </button>
            <button type="button" className="btn-sm btn-ghost" onClick={() => setRightOpen(!rightOpen)} title={rightOpen ? "Hide inspector" : "Show inspector"} aria-pressed={rightOpen}>
              <PanelRight size={15} />
            </button>
          </div>

          <div className="explorer-canvas">
            {view === "graph" ? (
              <GraphCanvas
                nodes={visible.nodes}
                edges={visible.edges}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={edge?.id ?? null}
                highlightNodeIds={highlight?.nodes ?? []}
                highlightEdgeIds={highlight?.edges ?? []}
                showEdgeLabels={showLabels}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  if (id) {
                    setEdge(null);
                    setRightOpen(true);
                  }
                }}
                onSelectEdge={(e) => {
                  setEdge(e);
                  if (e) {
                    setSelectedNodeId(null);
                    setRightOpen(true);
                  }
                }}
                onExpandNode={(id) => doExpand(id, true)}
                controlsRef={controlsRef}
              />
            ) : (
              <div className="explorer-tree">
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
          </div>

          <div className="explorer-status">
            <span>Click selects · double-click expands · Esc clears · F fits</span>
            {highlight && <span><strong>{highlight.label}</strong> — click a hop or X to clear</span>}
          </div>

          {insight && (
            <div className="explorer-insight">
              <InsightPanel insight={insight} />
            </div>
          )}
        </section>

        {/* RIGHT — contextual inspector */}
        <aside className="explorer-panel explorer-right" aria-label="Inspector">
          {highlight && (
            <div className="insp-section">
              <div className="row">
                <h4 className="grow" style={{ margin: 0 }}>{highlight.label}</h4>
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
            <>
              <div className="insp-section">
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
                {selectedNode.aliases && selectedNode.aliases.length > 0 && (
                  <p className="tiny">Also known as: {selectedNode.aliases.join("; ")}</p>
                )}
                {Object.keys(selectedAttrs).length > 0 && (
                  <dl className="kv">
                    {Object.entries(selectedAttrs).map(([k, v]) => (
                      <div key={k} style={{ display: "contents" }}>
                        <dt>{k}</dt>
                        <dd>{String(v ?? "—")}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {incident.length > 0 && (
                  <p className="tiny mt">
                    {verifiedCount} of {incident.length} loaded relationships verified
                  </p>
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
                  </p>
                )}
              </div>

              <div className="insp-section">
                <h4>Connections · {incident.length}</h4>
                {incident.length === 0 ? (
                  <p className="empty">No relationships loaded. Expand to discover connections.</p>
                ) : (
                  <ul className="list">
                    {outgoing.map((e) => (
                      <li key={e.id}>
                        <span className="badge b-type-Organization mono">→ {e.rel_type}</span>
                        <button type="button" className="btn-sm btn-ghost grow" style={{ justifyContent: "flex-start" }} onClick={() => setSelectedNodeId(e.to_id)}>
                          {names.get(e.to_id) ?? e.to_id}
                        </button>
                      </li>
                    ))}
                    {incoming.map((e) => (
                      <li key={e.id}>
                        <span className="badge b-type-Organization mono">← {e.rel_type}</span>
                        <button type="button" className="btn-sm btn-ghost grow" style={{ justifyContent: "flex-start" }} onClick={() => setSelectedNodeId(e.from_id)}>
                          {names.get(e.from_id) ?? e.from_id}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="insp-section">
                <h4>Notes · {notes?.length ?? "…"}</h4>
                {notesErr && <div className="err">{notesErr}</div>}
                {notes === null ? (
                  <p className="empty">Loading notes…</p>
                ) : notes.length === 0 ? (
                  <p className="empty">No notes on this entity yet.</p>
                ) : (
                  <ul className="list">
                    {notes.map((n) => (
                      <li key={n.id}>
                        <span className="grow" style={{ whiteSpace: "pre-wrap" }}>
                          {n.body}
                          <br />
                          <span className="tiny">{fmtDate(n.created_at)}</span>
                        </span>
                        <button type="button" className="btn-sm" onClick={() => setPendingDelete(n)}>
                          Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt">
                  <textarea
                    placeholder="Add a private observation…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={2}
                    style={{ width: "100%", font: "inherit" }}
                  />
                  <div className="row mt">
                    <button className="btn-primary btn-sm" onClick={addNote} disabled={!draft.trim()}>
                      Add note
                    </button>
                  </div>
                </div>
              </div>

              <div className="insp-section">
                <h4>Evidence</h4>
                <EvidenceRefs ids={nodeSources} />
              </div>
            </>
          ) : edge ? (
            <>
              <div className="insp-section">
                <div className="row">
                  <h3 className="grow" style={{ margin: 0 }}>Relationship</h3>
                  <button type="button" className="btn-sm btn-ghost" onClick={() => setEdge(null)} title="Clear selection (Esc)">
                    <X size={13} />
                  </button>
                </div>
                <p>
                  <span className="badge b-type-Organization mono">{edge.rel_type}</span>{" "}
                  <span className={`badge ${edge.confidence === "verified" ? "b-verified" : edge.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                    {edge.confidence}
                  </span>
                </p>
                <dl className="kv">
                  <div style={{ display: "contents" }}>
                    <dt>Source</dt>
                    <dd>{names.get(edge.from_id) ?? edge.from_id}</dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Target</dt>
                    <dd>{names.get(edge.to_id) ?? edge.to_id}</dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Period</dt>
                    <dd>{fmtDate(edge.start_date)} → {edge.end_date ? fmtDate(edge.end_date) : "ongoing"}</dd>
                  </div>
                  {edge.note && (
                    <div style={{ display: "contents" }}>
                      <dt>Description</dt>
                      <dd>{edge.note}</dd>
                    </div>
                  )}
                  {edge.created_by && (
                    <div style={{ display: "contents" }}>
                      <dt>Added by</dt>
                      <dd>{edge.created_by}</dd>
                    </div>
                  )}
                  <div style={{ display: "contents" }}>
                    <dt>Verification</dt>
                    <dd>
                      {edge.confidence === "verified"
                        ? edge.last_verified_by
                          ? `Verified by ${edge.last_verified_by}`
                          : "Verified"
                        : edge.confidence === "inferred"
                          ? "Machine-inferred — needs human review"
                          : "Unconfirmed"}
                    </dd>
                  </div>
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
              <div className="insp-section">
                <h4>Evidence</h4>
                <EvidenceRefs ids={[edge.source]} />
              </div>
            </>
          ) : (
            <div className="insp-section">
              <h4>Inspector</h4>
              <p className="empty">
                Select a node or relationship in the graph. Double-click a node to expand it.
                Opening profiles never resets this investigation.
              </p>
            </div>
          )}
        </aside>
      </div>
      {pendingDelete && (
        <ConfirmDialog
          title="Delete note?"
          body={`“${pendingDelete.body.slice(0, 120)}${pendingDelete.body.length > 120 ? "…" : ""}” will be permanently removed.`}
          confirmLabel="Delete"
          danger
          onConfirm={confirmDeleteNote}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </main>
  );
}
