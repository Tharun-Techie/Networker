"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Expand, FoldVertical, LocateFixed, X } from "lucide-react";
import EvidenceRefs from "@/components/EvidenceRefs";
import HierarchyCanvas, { type HierarchyControls } from "@/components/HierarchyCanvas";
import { profileHrefFor } from "@/components/EntityIndex";
import { api, type GraphEdge, type GraphNode, type TreeNode } from "@/lib/api";

/** Above this many tree nodes the view refuses further expansion. */
const MAX_TREE_NODES = 200;

function findInTree(t: TreeNode, id: string): TreeNode | null {
  if (t.node.id === id) return t;
  for (const c of t.children) {
    const f = findInTree(c, id);
    if (f) return f;
  }
  return null;
}

function countNodes(t: TreeNode): number {
  return 1 + t.children.reduce((n, c) => n + countNodes(c), 0);
}

function collectEdges(t: TreeNode): GraphEdge[] {
  const out: GraphEdge[] = [];
  const visit = (n: TreeNode) => {
    for (const c of n.children) {
      if (c.edge) out.push(c.edge);
      visit(c);
    }
  };
  visit(t);
  return out;
}

const DIRECTOR_RELS = ["director_of", "board_member_of", "chairman_of", "trustee_of", "founder_of"];

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

/**
 * Dedicated organization-hierarchy investigation view (V2).
 * Interactive tree over the existing hierarchy API — ownership and corporate
 * dimensions, incremental expand/collapse, re-rooting, and an inspector that
 * never disturbs the Graph Explorer state.
 */
export default function OrgHierarchyPage() {
  const params = useParams();
  const originId = params.id as string;
  const [rootId, setRootId] = useState(originId);
  const [dim, setDim] = useState<"ownership" | "corporate">("ownership");
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null);
  const [notesCount, setNotesCount] = useState<number | null>(null);
  const [parents, setParents] = useState<TreeNode[]>([]);
  const [associates, setAssociates] = useState<Array<{ node: GraphNode; rel: string }>>([]);
  const controlsRef = useRef<HierarchyControls | null>(null);

  const load = useCallback(async (root: string, dimension: "ownership" | "corporate") => {
    setLoading(true);
    setErr("");
    try {
      const t = await api.hierarchy(root, dimension, "down", 4);
      setTree(t);
      setSelectedNodeId(root);
      setSelectedEdge(null);
    } catch (e) {
      setTree(null);
      setErr(e instanceof Error ? e.message : "Hierarchy failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setRootId(originId);
    load(originId, dim);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originId]);

  useEffect(() => {
    load(rootId, dim);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dim]);

  const selected = selectedNodeId && tree ? findInTree(tree, selectedNodeId) : null;
  const edges = useMemo(() => (tree ? collectEdges(tree) : []), [tree]);
  const incident = useMemo(
    () => (selectedNodeId ? edges.filter((e) => e.from_id === selectedNodeId || e.to_id === selectedNodeId) : []),
    [edges, selectedNodeId],
  );
  const nodeCount = tree ? countNodes(tree) : 0;

  // Inspector context: parents, associated people, notes — all live queries.
  useEffect(() => {
    setParents([]);
    setAssociates([]);
    setNotesCount(null);
    if (!selectedNodeId) return;
    let live = true;
    api
      .hierarchy(selectedNodeId, dim, "up", 1)
      .then((t) => {
        if (live) setParents(t.children);
      })
      .catch(() => {});
    api
      .expand(selectedNodeId, 1)
      .then((g) => {
        if (!live) return;
        const byId = new Map(g.nodes.map((n) => [n.id, n]));
        setAssociates(
          g.edges
            .filter((e) => e.to_id === selectedNodeId && DIRECTOR_RELS.includes(e.rel_type))
            .map((e) => ({ node: byId.get(e.from_id)!, rel: e.rel_type }))
            .filter((a) => a.node),
        );
      })
      .catch(() => {});
    api
      .listNotes(selectedNodeId)
      .then((ns) => {
        if (live) setNotesCount(ns.length);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [selectedNodeId, dim]);

  const toggleExpand = async (id: string) => {
    if (!tree) return;
    setErr("");
    const target = findInTree(tree, id);
    if (!target) return;
    if (target.children.length > 0) {
      // Collapse: prune the subtree (re-expand refetches deterministically).
      const prune = (t: TreeNode): TreeNode =>
        t.node.id === id ? { ...t, children: [] } : { ...t, children: t.children.map(prune) };
      setTree(prune(tree));
      return;
    }
    try {
      if (nodeCount >= MAX_TREE_NODES) {
        setErr(`Tree limit reached (${MAX_TREE_NODES} nodes) — collapse a branch first.`);
        return;
      }
      const sub = await api.hierarchy(id, dim, "down", 1);
      if (sub.children.length === 0) {
        setErr(`No further ${dim} relationships under ${target.node.name}.`);
        return;
      }
      const known = new Set<string>();
      const collect = (t: TreeNode) => {
        known.add(t.node.id);
        for (const c of t.children) collect(c);
      };
      collect(tree);
      const graft = (t: TreeNode): TreeNode =>
        t.node.id === id
          ? { ...t, children: sub.children.filter((c) => !known.has(c.node.id)) }
          : { ...t, children: t.children.map(graft) };
      setTree(graft(tree));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Expand failed");
    }
  };

  const makeRoot = (id: string) => {
    setRootId(id);
    load(id, dim);
  };

  const selectedProfileHref = selected ? profileHrefFor(selected.node.label, selected.node.id) : null;
  const selectedAttrs = (selected?.node.attributes ?? {}) as Record<string, unknown>;

  return (
    <main className="nw-main nw-explore">
      <div className="explorer hier">
        <section className="explorer-center" aria-label="Hierarchy canvas">
          <div className="explorer-toolbar">
            <Link className="btn-sm" href={`/org/${originId}`} title="Back to the originating profile">
              <ArrowLeft size={13} /> Profile
            </Link>
            <span className="grow">
              <strong>{tree?.node.name ?? "Hierarchy"}</strong>{" "}
              <span className="tiny mono">
                {nodeCount} nodes · {edges.length} links
              </span>
            </span>
            {(["ownership", "corporate"] as const).map((d) => (
              <button
                key={d}
                type="button"
                className="chip"
                aria-pressed={dim === d}
                onClick={() => setDim(d)}
                title={d === "ownership" ? "Organizations and subsidiaries" : "Organizations plus directors and founders"}
              >
                {d}
              </button>
            ))}
            {rootId !== originId && (
              <button type="button" className="btn-sm" onClick={() => makeRoot(originId)} title="Return to the originating organization">
                Origin
              </button>
            )}
          </div>

          <div className="explorer-canvas">
            {loading ? (
              <div className="explorer-tree"><p className="empty">Loading hierarchy…</p></div>
            ) : err && !tree ? (
              <div className="explorer-tree"><div className="err">{err}</div></div>
            ) : (
              <HierarchyCanvas
                tree={tree}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdge?.id ?? null}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  if (id) setSelectedEdge(null);
                }}
                onSelectEdge={(e) => {
                  setSelectedEdge(e);
                  if (e) setSelectedNodeId(null);
                }}
                onExpandNode={toggleExpand}
                controlsRef={controlsRef}
              />
            )}
          </div>

          <div className="explorer-status">
            <span>Click selects · double-click expands/collapses · Esc clears · F fits</span>
            {err && tree && <span style={{ color: "var(--danger)" }}>{err}</span>}
          </div>
        </section>

        <aside className="explorer-panel explorer-right" aria-label="Inspector">
          {selected ? (
            <>
              <div className="insp-section">
                <div className="row">
                  <h3 className="grow" style={{ margin: 0 }}>{selected.node.name}</h3>
                  <button type="button" className="btn-sm btn-ghost" onClick={() => setSelectedNodeId(null)} title="Clear selection (Esc)">
                    <X size={13} />
                  </button>
                </div>
                <p>
                  <span className={`badge b-type-${selected.node.label ?? "Concept"}`}>{selected.node.label ?? "?"}</span>{" "}
                  <span className="tiny mono">{selected.node.id}</span>
                </p>
                {selected.node.aliases && selected.node.aliases.length > 0 && (
                  <p className="tiny">Also known as: {selected.node.aliases.join("; ")}</p>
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
                <div className="row wrap mt">
                  <button type="button" className="btn-sm btn-primary" onClick={() => toggleExpand(selected.node.id)}>
                    {selected.children.length > 0 ? (<><FoldVertical size={13} /> Collapse</>) : (<><Expand size={13} /> Expand</>)}
                  </button>
                  <button type="button" className="btn-sm" onClick={() => controlsRef.current?.centerOn(selected.node.id)}>
                    <LocateFixed size={13} /> Center
                  </button>
                  {selected.node.id !== rootId && selected.node.label === "Organization" && (
                    <button type="button" className="btn-sm" onClick={() => makeRoot(selected.node.id)} title="Reload this hierarchy rooted here">
                      Make root
                    </button>
                  )}
                </div>
                {selectedProfileHref ? (
                  <p className="mt">
                    <Link href={selectedProfileHref}>Open full profile →</Link>
                    {" · "}
                    <Link href={`/?node=${selected.node.id}`}>Investigate in Explorer →</Link>
                  </p>
                ) : (
                  <p className="tiny mt">
                    <Link href={`/?node=${selected.node.id}`}>Investigate in Explorer →</Link>
                  </p>
                )}
              </div>

              <div className="insp-section">
                <h4>Structure</h4>
                <dl className="kv">
                  <div style={{ display: "contents" }}>
                    <dt>Parents</dt>
                    <dd>
                      {parents.length === 0 ? (
                        "None recorded"
                      ) : (
                        parents.map((p) => (
                          <span key={p.node.id}>
                            <button type="button" className="btn-sm btn-ghost" onClick={() => makeRoot(p.node.id)} title="Re-root here">
                              {p.node.name}
                            </button>{" "}
                          </span>
                        ))
                      )}
                    </dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Subsidiaries</dt>
                    <dd>{selected.children.length === 0 ? "None loaded" : selected.children.map((c) => c.node.name).join("; ")}</dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Directors & founders</dt>
                    <dd>
                      {associates.length === 0 ? (
                        "None recorded"
                      ) : (
                        associates.map((a) => (
                          <span key={a.node.id}>
                            <Link href={`/person/${a.node.id}`}>{a.node.name}</Link>{" "}
                            <span className="tiny mono">({a.rel})</span>{" "}
                          </span>
                        ))
                      )}
                    </dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Notes</dt>
                    <dd>{notesCount === null ? "…" : notesCount === 0 ? "None yet" : `${notesCount} (manage on profile)`}</dd>
                  </div>
                </dl>
              </div>

              <div className="insp-section">
                <h4>Evidence</h4>
                <EvidenceRefs ids={incident.map((e) => e.source)} />
              </div>
            </>
          ) : selectedEdge ? (
            <>
              <div className="insp-section">
                <div className="row">
                  <h3 className="grow" style={{ margin: 0 }}>Relationship</h3>
                  <button type="button" className="btn-sm btn-ghost" onClick={() => setSelectedEdge(null)} title="Clear selection (Esc)">
                    <X size={13} />
                  </button>
                </div>
                <p>
                  <span className="badge b-type-Organization mono">{selectedEdge.rel_type}</span>{" "}
                  <span className={`badge ${selectedEdge.confidence === "verified" ? "b-verified" : selectedEdge.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                    {selectedEdge.confidence}
                  </span>
                </p>
                <dl className="kv">
                  <div style={{ display: "contents" }}>
                    <dt>Direction</dt>
                    <dd className="mono">{selectedEdge.from_id} → {selectedEdge.to_id}</dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Period</dt>
                    <dd>{fmtDate(selectedEdge.start_date)} → {selectedEdge.end_date ? fmtDate(selectedEdge.end_date) : "ongoing"}</dd>
                  </div>
                  {(selectedEdge.rel_type === "owns" || selectedEdge.rel_type === "subsidiary_of") && (
                    <div style={{ display: "contents" }}>
                      <dt>Ownership stake</dt>
                      <dd>Not recorded — links carry source, dates and confidence, no percentages. Missing data, not zero ownership.</dd>
                    </div>
                  )}
                  {selectedEdge.note && (
                    <div style={{ display: "contents" }}>
                      <dt>Description</dt>
                      <dd>{selectedEdge.note}</dd>
                    </div>
                  )}
                  <div style={{ display: "contents" }}>
                    <dt>Verification</dt>
                    <dd>
                      {selectedEdge.confidence === "verified"
                        ? selectedEdge.last_verified_by
                          ? `Verified by ${selectedEdge.last_verified_by}`
                          : "Verified"
                        : selectedEdge.confidence === "inferred"
                          ? "Machine-inferred — needs human review"
                          : "Unconfirmed"}
                    </dd>
                  </div>
                </dl>
                <div className="row wrap mt">
                  <button type="button" className="btn-sm" onClick={() => setSelectedNodeId(selectedEdge.from_id)}>
                    Inspect source
                  </button>
                  <button type="button" className="btn-sm" onClick={() => setSelectedNodeId(selectedEdge.to_id)}>
                    Inspect target
                  </button>
                  <Link className="btn-sm btn" href={`/?node=${selectedEdge.from_id}`}>Explorer →</Link>
                </div>
              </div>
              <div className="insp-section">
                <h4>Evidence</h4>
                <EvidenceRefs ids={[selectedEdge.source]} />
              </div>
            </>
          ) : (
            <div className="insp-section">
              <h4>Inspector</h4>
              <p className="empty">Select a node or link. Double-click expands a branch; expanding again collapses it.</p>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
