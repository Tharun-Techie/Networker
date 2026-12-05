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
  X,
} from "lucide-react";
import FilterPanel from "@/components/FilterPanel";
import { NODE_TYPES } from "@networker/shared";
import CytoscapeCanvas, { type GraphControls } from "@/components/CytoscapeCanvas";
import AnalysisPanel from "@/components/AnalysisPanel";
import HierarchyTree from "@/components/HierarchyTree";
import InsightPanel from "@/components/InsightPanel";
import NodePicker from "@/components/NodePicker";
import { profileHrefFor } from "@/components/EntityIndex";
import Typeahead from "@/components/Typeahead";
import { detectCommunities } from "@/lib/graph-analysis";
import {
  clearRecents,
  deleteView,
  loadRecents,
  loadViews,
  pushRecent,
  saveView,
  type RecentPick,
  type SavedView,
} from "@/lib/views";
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

/** Source references: title, quote, page ref and date — never a bare ID. */
function EvidenceRefs({ ids }: { ids: string[] }) {
  const uniq = useMemo(() => [...new Set(ids)].slice(0, 8), [ids]);
  const [docs, setDocs] = useState<
    Record<string, { title: string; quote: string | null; page_ref: string | null; date: string } | null>
  >({});
  useEffect(() => {
    let live = true;
    setDocs({});
    if (uniq.length === 0) return;
    Promise.all(
      uniq.map((id) =>
        api
          .evidence(id)
          .then((d) => ({
            id,
            doc: {
              title: d.title,
              quote: d.quote,
              page_ref: d.page_ref,
              date: d.created_at ? new Date(d.created_at).toLocaleDateString() : "—",
            },
          }))
          .catch(() => ({ id, doc: null })),
      ),
    ).then((rows) => {
      if (!live) return;
      const m: Record<string, { title: string; quote: string | null; page_ref: string | null; date: string } | null> = {};
      for (const r of rows) m[r.id] = r.doc;
      setDocs(m);
    });
    return () => {
      live = false;
    };
  }, [uniq]);
  if (uniq.length === 0) return <p className="empty">No linked evidence.</p>;
  return (
    <ul className="list">
      {uniq.map((id) => {
        const doc = docs[id];
        return (
          <li key={id}>
            <span className="grow">
              {doc === undefined ? (
                <span className="tiny">Loading…</span>
              ) : doc === null ? (
                <span className="mono">{id.slice(0, 8)} (unresolvable)</span>
              ) : (
                <>
                  <strong>{doc.title}</strong>{" "}
                  <span className="tiny mono">· {id.slice(0, 8)}</span>
                  {doc.quote && (
                    <span className="tiny" style={{ display: "block", fontStyle: "italic" }}>
                      “{doc.quote}”
                    </span>
                  )}
                  <span className="tiny" style={{ display: "block" }}>
                    {doc.page_ref ? `${doc.page_ref} · ` : ""}{doc.date}
                  </span>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** A single path hop with its evidence title; click selects the edge. */
function HopRowView({
  row,
  edge,
  onSelectEdge,
}: {
  row: { text: string; edgeId: string | null };
  edge: GraphEdge | null;
  onSelectEdge: (e: GraphEdge) => void;
}) {
  const [title, setTitle] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setTitle(null);
    const src = edge?.source;
    if (!src) return;
    api
      .evidence(src)
      .then((d) => {
        if (live) setTitle(d.title);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [edge?.source]);
  if (!row.edgeId || !edge) return <li className="mono">{row.text}</li>;
  return (
    <li className="mono">
      <button
        type="button"
        className="btn-sm btn-ghost grow"
        style={{ justifyContent: "flex-start" }}
        onClick={() => onSelectEdge(edge)}
        title={title ?? "Select this relationship in the graph"}
      >
        {row.text}
        {title && <span className="tiny"> · {title}</span>}
      </button>
    </li>
  );
}

const ALL_CONFIDENCE = ["verified", "inferred", "unconfirmed"];

interface HopRow {
  text: string;
  edgeId: string | null;
}

interface CompareGroup {
  title: string;
  rows: HopRow[];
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
  const [confidence, setConfidence] = useState<string[]>([...ALL_CONFIDENCE]);
  const [insight, setInsight] = useState<Insight | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<"graph" | "tree">("graph");
  const [egoId, setEgoId] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pathMode, setPathMode] = useState<"shortest" | "strongest">("shortest");
  const [groupsOn, setGroupsOn] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewName, setViewName] = useState("");
  const [recents, setRecents] = useState<RecentPick[]>([]);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [treeDim, setTreeDim] = useState<"ownership" | "family" | "corporate">("ownership");
  const [treeRoot, setTreeRoot] = useState("");
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  // Expansion provenance: which expansion introduced which nodes (for collapse).
  const [expandedBy, setExpandedBy] = useState<Record<string, string[]>>({});
  const [seedIds, setSeedIds] = useState<Set<string>>(new Set());
  // Path highlight + human-readable hop list / compare groups.
  const [highlight, setHighlight] = useState<{
    nodes: string[];
    edges: string[];
    label: string;
    hops: HopRow[];
    groups?: CompareGroup[];
  } | null>(null);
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
    const sinceMs = since ? new Date(`${since}T00:00:00`).getTime() : null;
    const untilMs = until ? new Date(`${until}T23:59:59`).getTime() : null;
    const timeOk = (e: GraphEdge) => {
      const s = e.start_date ? new Date(e.start_date).getTime() : null;
      const t = e.end_date ? new Date(e.end_date).getTime() : null;
      if (sinceMs !== null && !Number.isNaN(sinceMs) && t !== null && !Number.isNaN(t) && t < sinceMs)
        return false;
      if (untilMs !== null && !Number.isNaN(untilMs) && s !== null && !Number.isNaN(s) && s > untilMs)
        return false;
      return true;
    };
    const edges = loaded.edges.filter(
      (e) =>
        keep.has(e.from_id) &&
        keep.has(e.to_id) &&
        confidence.includes(e.confidence ?? "unconfirmed") &&
        timeOk(e),
    );
    const used = new Set<string>();
    for (const e of edges) {
      used.add(e.from_id);
      used.add(e.to_id);
    }
    if (egoId) used.add(egoId);
    for (const id of pinnedIds) used.add(id);
    if (selectedNodeId) used.add(selectedNodeId);
    return {
      nodes: loaded.nodes.filter((n) => keep.has(n.id) && (used.has(n.id) || loaded.edges.length === 0)),
      edges,
    };
  }, [loaded, nodeTypes, confidence, since, until, egoId, pinnedIds, selectedNodeId]);

  // Communities over the visible graph; rendered as compound groups.
  const communities = useMemo(() => {
    if (!groupsOn || visible.nodes.length === 0) return {};
    const entries = [...detectCommunities(visible).entries()];
    return Object.fromEntries(entries) as Record<string, number>;
  }, [visible, groupsOn]);

  // Selecting a group highlights its members and dims the rest.
  useEffect(() => {
    if (selectedGroup === null || Object.keys(communities).length === 0) return;
    const ids = Object.entries(communities)
      .filter(([, g]) => g === selectedGroup)
      .map(([id]) => id);
    const edgeIds = visible.edges
      .filter((e) => ids.includes(e.from_id) && ids.includes(e.to_id))
      .map((e) => e.id);
    setHighlight({ nodes: ids, edges: edgeIds, label: `Group ${selectedGroup}`, hops: [] });
  }, [selectedGroup, communities, visible]);

  // Load persisted views + recents once.
  useEffect(() => {
    setViews(loadViews());
    setRecents(loadRecents());
  }, []);

  // Handoff from Search ("Open in graph"): expand the requested ego root.
  const egoHandoff = useRef(false);
  useEffect(() => {
    if (egoHandoff.current) return;
    egoHandoff.current = true;
    try {
      const id = window.sessionStorage.getItem("nw.openEgo");
      if (id) {
        window.sessionStorage.removeItem("nw.openEgo");
        void doExpand(id, false);
      }
    } catch {
      /* handoff is a convenience */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  /** Open a search result: recenter when already loaded, else build the ego graph. */
  const openResult = async (id: string, name: string, label: string) => {
    setRecents(pushRecent({ id, name, label, at: new Date().toISOString() }));
    if (loaded.nodes.some((n) => n.id === id)) {
      setSelectedNodeId(id);
      setEdge(null);
      setRightOpen(true);
      controlsRef.current?.centerOn(id);
      return;
    }
    await doExpand(id, false);
    controlsRef.current?.centerOn(id);
  };

  const applyView = async (v: SavedView) => {
    setErr("");
    setDepth(v.depth);
    setRel(v.rel);
    setNodeTypes([...v.nodeTypes]);
    setConfidence([...v.confidence]);
    setSince(v.since);
    setUntil(v.until);
    const ok = await doExpand(v.seedId, false, {
      depth: v.depth,
      rel: v.rel,
      since: v.since,
      until: v.until,
    });
    if (!ok) {
      setErr(`Saved view "${v.name}" points at a missing entity (id ${v.seedId}).`);
    }
  };

  const saveCurrentView = () => {
    const name = viewName.trim();
    if (!name || !egoId) return;
    setViews(
      saveView({
        name,
        seedId: egoId,
        depth,
        rel,
        nodeTypes,
        confidence,
        since,
        until,
        savedAt: new Date().toISOString(),
      }),
    );
    setViewName("");
  };

  const doExpand = async (
    id: string,
    accumulate: boolean,
    overrides?: { depth?: number; rel?: string[]; since?: string; until?: string },
  ): Promise<boolean> => {
    setErr("");
    try {
      if (accumulate && loaded.nodes.length >= MAX_NODES) {
        setErr(`Graph limit reached (${MAX_NODES} nodes) — collapse a branch first.`);
        return false;
      }
      const d = Math.max(1, Math.min(3, overrides?.depth ?? depth));
      const before = new Set(loaded.nodes.map((n) => n.id));
      const next = await api.expand(
        id,
        d,
        overrides?.rel ?? rel,
        overrides?.since ?? since,
        overrides?.until ?? until,
      );
      if (accumulate) {
        const added = next.nodes.map((n) => n.id).filter((nid) => !before.has(nid));
        if (added.length > 0) {
          setExpandedBy((m) => ({ ...m, [id]: [...(m[id] ?? []), ...added] }));
        }
        setLoaded((g) => mergeGraph(g, next));
      } else {
        if (next.nodes.length === 0) {
          setErr("No data found for that entity — it may have been deleted.");
          return false;
        }
        setSeedIds(new Set(next.nodes.map((n) => n.id)));
        setEgoId(id);
        setExpandedBy({});
        setSelectedNodeId(null);
        setEdge(null);
        setHighlight(null);
        setSelectedGroup(null);
        setLoaded(next);
      }
      setInsight(null);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Expand failed");
      return false;
    }
  };

  const collapseBranch = (id: string) => {
    // Pinned nodes, the ego root, and seeds survive any collapse.
    const doomed = new Set(
      (expandedBy[id] ?? []).filter(
        (nid) => !seedIds.has(nid) && nid !== egoId && !pinnedIds.includes(nid),
      ),
    );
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
    setEgoId(null);
    setPinnedIds([]);
    setSelectedGroup(null);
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
          ? await api.path(selectedNodeId, pathTarget.id, pathMode)
          : kind === "common"
            ? await api.common(selectedNodeId, pathTarget.id)
            : kind === "connectors"
              ? await api.connectors(selectedNodeId, pathTarget.id)
              : await api.sharedEmployment(selectedNodeId, pathTarget.id);
      setLoaded((g) => mergeGraph(g, res));
      const rNames = new Map([...loaded.nodes, ...res.nodes].map((n) => [n.id, n.name]));
      const hops: HopRow[] = res.edges.map((e) => ({
        text: edgeLabel(e, rNames),
        edgeId: e.id,
      }));
      let groups: CompareGroup[] | undefined;
      if (kind === "common" || kind === "shared") {
        // Hidden connections, grouped by what they share: orgs, institutions, family.
        const byLabel = new Map<string, GraphNode[]>();
        for (const n of res.nodes) {
          const key = n.label ?? "?";
          if (!byLabel.has(key)) byLabel.set(key, []);
          byLabel.get(key)!.push(n);
        }
        const titleFor = (label: string) =>
          label === "Organization"
            ? "Shared organizations"
            : label === "Institution"
              ? "Shared institutions"
              : label === "Family"
                ? "Shared family links"
                : `Shared ${label.toLowerCase()}s`;
        groups = [...byLabel.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, members]) => ({
            title: titleFor(label),
            rows: members.map((m) => ({ text: rNames.get(m.id) ?? m.id, edgeId: null })),
          }));
      }
      setHighlight({
        nodes: res.nodes.map((n) => n.id),
        edges: res.edges.map((e) => e.id),
        label: kind === "path" && pathMode === "strongest" ? `Strongest ${what.toLowerCase()}` : what,
        hops,
        groups,
      });
      if (res.nodes.length === 0) {
        const checked =
          kind === "common" || kind === "shared"
            ? " — checked shared orgs, institutions, and family links"
            : "";
        setErr(`No ${what.toLowerCase()} found between these nodes${checked}.`);
      }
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
                  secondary: `${h.fuzzy ? "~ fuzzy · " : ""}match ${h.score.toFixed(2)}`,
                  badge: h.label,
                }));
              }}
              onQueryChange={setQ}
              onSelect={(opt) => void openResult(opt.id, opt.primary, opt.badge ?? "?")}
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
                    <button className="btn-sm" onClick={() => void openResult(h.id, h.name, h.label)}>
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
            confidence={confidence}
            setConfidence={setConfidence}
          />

          {q.trim() === "" && recents.length > 0 && (
            <div className="rail-section">
              <div className="row">
                <h4 className="grow" style={{ margin: 0 }}>Recent searches</h4>
                <button
                  type="button"
                  className="btn-sm btn-ghost"
                  onClick={() => {
                    clearRecents();
                    setRecents([]);
                  }}
                >
                  Clear
                </button>
              </div>
              <ul className="list mt">
                {recents.map((r) => (
                  <li key={r.id}>
                    <span className={`badge b-type-${r.label}`}>{r.label}</span>
                    <button
                      type="button"
                      className="btn-sm btn-ghost grow"
                      style={{ justifyContent: "flex-start" }}
                      onClick={() => void openResult(r.id, r.name, r.label)}
                    >
                      {r.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rail-section">
            <h4>Saved views</h4>
            <div className="row">
              <input
                aria-label="View name"
                placeholder="Name this view…"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
                style={{ flex: 1, minWidth: 0, font: "inherit", padding: 6, borderRadius: 6 }}
                disabled={!egoId}
              />
              <button
                type="button"
                className="btn-sm"
                disabled={!viewName.trim() || !egoId}
                onClick={saveCurrentView}
                title={egoId ? "Save seed, depth and filters as a reusable view" : "Expand an entity first"}
              >
                Save
              </button>
            </div>
            {views.length > 0 && (
              <ul className="list mt">
                {views.map((v) => (
                  <li key={v.name}>
                    <button
                      type="button"
                      className="btn-sm btn-ghost grow"
                      style={{ justifyContent: "flex-start" }}
                      onClick={() => void applyView(v)}
                      title={`depth ${v.depth} · ${v.nodeTypes.join(", ")}`}
                    >
                      {v.name}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-ghost"
                      onClick={() => setViews(deleteView(v.name))}
                      title={`Delete view "${v.name}"`}
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rail-section">
            <h4>Path investigation</h4>
            <NodePicker label="Target node" value={pathTarget} onPick={setPathTarget} />
            <div className="row mt" role="group" aria-label="Path mode">
              {(["shortest", "strongest"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="chip"
                  aria-pressed={pathMode === m}
                  onClick={() => setPathMode(m)}
                  title={
                    m === "shortest"
                      ? "Fewest hops"
                      : "Highest total confidence weight (verified 3, inferred 2, unconfirmed 1)"
                  }
                >
                  {m === "shortest" ? "Shortest" : "Strongest"}
                </button>
              ))}
            </div>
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
                  <button key={n.id} className="chip" onClick={() => void doExpand(n.id, true)}>
                    {n.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <AnalysisPanel
            graph={visible}
            names={names}
            communities={communities}
            groupsOn={groupsOn}
            onToggleGroups={(on) => {
              setGroupsOn(on);
              if (!on) {
                setSelectedGroup(null);
                if (highlight?.label.startsWith("Group ")) setHighlight(null);
              }
            }}
            selectedGroup={selectedGroup}
            onSelectGroup={setSelectedGroup}
            onSelectNode={(id) => {
              setSelectedNodeId(id);
              setEdge(null);
              setRightOpen(true);
              controlsRef.current?.centerOn(id);
            }}
            onSelectEdge={(id) => {
              const found = loaded.edges.find((e) => e.id === id) ?? null;
              if (found) {
                setEdge(found);
                setSelectedNodeId(null);
                setRightOpen(true);
              }
            }}
          />
        </aside>

        {/* CENTER — graph canvas */}
        <section className="explorer-center" aria-label="Graph canvas">
          <div className="explorer-toolbar">
            <button type="button" className="btn-sm btn-ghost" onClick={() => setLeftOpen(!leftOpen)} title={leftOpen ? "Hide controls" : "Show controls"} aria-pressed={leftOpen}>
              <PanelLeft size={15} />
            </button>
            <span className="tiny mono">
              {egoId ? <>Ego: {names.get(egoId) ?? egoId} · depth {depth} · </> : null}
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
            <button className="btn-primary btn-sm" onClick={doInsight} disabled={visible.nodes.length === 0}>
              <Sparkles size={13} /> Insight
            </button>
            <button type="button" className="btn-sm btn-ghost" onClick={() => setRightOpen(!rightOpen)} title={rightOpen ? "Hide inspector" : "Show inspector"} aria-pressed={rightOpen}>
              <PanelRight size={15} />
            </button>
          </div>

          <div className="explorer-canvas">
            {view === "graph" ? (
              <CytoscapeCanvas
                nodes={visible.nodes}
                edges={visible.edges}
                egoId={egoId}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={edge?.id ?? null}
                highlightNodeIds={highlight?.nodes ?? []}
                highlightEdgeIds={highlight?.edges ?? []}
                pinnedIds={pinnedIds}
                communities={groupsOn ? communities : {}}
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
                onExpandNode={(id) => void doExpand(id, true)}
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
            <span>Click selects · double-click expands · drag moves · Esc clears · F fits</span>
            {highlight && <span><strong>{highlight.label}</strong> — click a hop to inspect it, X to clear</span>}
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
              {highlight.groups ? (
                highlight.groups.length === 0 ? (
                  <p className="empty">No shared connections — checked orgs, institutions, and family links.</p>
                ) : (
                  highlight.groups.map((g) => (
                    <div key={g.title} className="mt">
                      <p className="tiny" style={{ margin: "4px 0" }}><strong>{g.title}</strong></p>
                      <ul className="list">
                        {g.rows.map((r, i) => (
                          <li key={i} className="mono">{r.text}</li>
                        ))}
                      </ul>
                    </div>
                  ))
                )
              ) : highlight.hops.length === 0 ? (
                <p className="empty">Nodes highlighted — no direct edges in this result.</p>
              ) : (
                <ul className="list">
                  {highlight.hops.map((h, i) => (
                    <HopRowView
                      key={`${h.edgeId ?? i}-${i}`}
                      row={h}
                      edge={loaded.edges.find((e) => e.id === h.edgeId) ?? null}
                      onSelectEdge={(e) => {
                        setEdge(e);
                        setSelectedNodeId(null);
                        setRightOpen(true);
                      }}
                    />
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
                  <button
                    type="button"
                    className="btn-sm"
                    aria-pressed={pinnedIds.includes(selectedNode.id)}
                    onClick={() =>
                      setPinnedIds((p) =>
                        p.includes(selectedNode.id)
                          ? p.filter((id) => id !== selectedNode.id)
                          : [...p, selectedNode.id],
                      )
                    }
                    title={
                      pinnedIds.includes(selectedNode.id)
                        ? "Unpin — this node can be collapsed away"
                        : "Pin — this node survives collapse"
                    }
                  >
                    {pinnedIds.includes(selectedNode.id) ? "Unpin" : "Pin"}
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
              {(() => {
                const conflicts = loaded.edges.filter(
                  (o) =>
                    o.id !== edge.id &&
                    ((o.from_id === edge.from_id && o.to_id === edge.to_id) ||
                      (o.from_id === edge.to_id && o.to_id === edge.from_id)) &&
                    (o.rel_type !== edge.rel_type || o.confidence !== edge.confidence),
                );
                if (conflicts.length === 0) return null;
                return (
                  <div className="insp-section">
                    <h4>Conflicting claims · {conflicts.length}</h4>
                    <ul className="list">
                      {conflicts.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            className="btn-sm btn-ghost grow"
                            style={{ justifyContent: "flex-start" }}
                            onClick={() => {
                              setEdge(c);
                              setSelectedNodeId(null);
                            }}
                            title="Inspect this conflicting claim"
                          >
                            <span className="badge b-type-Organization mono">{c.rel_type}</span>{" "}
                            <span className={`badge ${c.confidence === "verified" ? "b-verified" : c.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                              {c.confidence}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <EvidenceRefs ids={conflicts.map((c) => c.source)} />
                  </div>
                );
              })()}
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
