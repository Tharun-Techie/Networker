"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Download, X } from "lucide-react";
import { downloadCsv } from "@/lib/csv";
import { profileHrefFor } from "@/components/EntityIndex";
import EvidenceRefs from "@/components/EvidenceRefs";
import NodePicker from "@/components/NodePicker";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import {
  api,
  type GraphEdge,
  type GraphNode,
  type GraphResult,
} from "@/lib/api";

const MAX_ENTITIES = 12;

type DirectionFilter = "both" | "out" | "in";
type ConfidenceFilter = "all" | "verified" | "inferred" | "unconfirmed";

function overlaps(e: GraphEdge, fromMs: number | null, untilMs: number | null): boolean {
  if (fromMs === null && untilMs === null) return true;
  const s = e.start_date ? new Date(e.start_date).getTime() : null;
  const t = e.end_date ? new Date(e.end_date).getTime() : null;
  if (s !== null && Number.isNaN(s)) return true;
  if (t !== null && Number.isNaN(t)) return true;
  if (fromMs !== null && (t ?? s ?? Infinity) < fromMs) return false;
  if (untilMs !== null && (s ?? t ?? -Infinity) > untilMs) return false;
  return true;
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

/**
 * Relationship matrix & comparative intelligence (V5). Rows × columns are the
 * selected entities; cells list stored relationships only. An empty cell
 * means no stored relationship under the active filters — never proof that
 * none exists in the real world.
 */
export default function MatrixPage() {
  return (
    <Suspense>
      <MatrixInner />
    </Suspense>
  );
}

function MatrixInner() {
  const searchParams = useSearchParams();
  const [ids, setIds] = useState<string[]>([]);
  const [graph, setGraph] = useState<GraphResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [relFilter, setRelFilter] = useState<string[]>([]);
  const [direction, setDirection] = useState<DirectionFilter>("both");
  const [confidence, setConfidence] = useState<ConfidenceFilter>("all");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [cell, setCell] = useState<{ row: string; col: string } | null>(null);
  const [cmpA, setCmpA] = useState("");
  const [cmpB, setCmpB] = useState("");
  const [cmp, setCmp] = useState<{
    label: string;
    nodes: GraphNode[];
    edges: GraphEdge[];
    note: string;
    pair?: [string, string];
  } | null>(null);
  const [cmpLoading, setCmpLoading] = useState(false);
  const [cmpErr, setCmpErr] = useState("");

  // Deep link (?ids=a,b,…) — e.g. "compare in Matrix" from the data explorer.
  useEffect(() => {
    const initial = searchParams.get("ids");
    if (initial) {
      const list = [...new Set(initial.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_ENTITIES);
      if (list.length > 0) setIds(list);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addEntity = (n: GraphNode | null) => {
    if (!n) return;
    setErr("");
    setIds((prev) => {
      if (prev.includes(n.id)) return prev;
      if (prev.length >= MAX_ENTITIES) {
        setErr(`Comparison limited to ${MAX_ENTITIES} entities — remove one first.`);
        return prev;
      }
      return [...prev, n.id];
    });
  };

  useEffect(() => {
    setCell(null);
    setCmp(null);
    if (ids.length === 0) {
      setGraph(null);
      return;
    }
    let live = true;
    setLoading(true);
    setErr("");
    api
      .subgraph(ids)
      .then((g) => {
        if (live) setGraph(g);
      })
      .catch((e) => {
        if (live) {
          setGraph(null);
          setErr(e instanceof Error ? e.message : "Failed to load relationships");
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [ids]);

  const names = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n.name])), [graph]);
  const nameOf = (id: string) => names.get(id) ?? id;
  const relTypesPresent = useMemo(
    () => [...new Set((graph?.edges ?? []).map((e) => e.rel_type))].sort(),
    [graph],
  );
  const activeRels = relFilter.length === 0 ? relTypesPresent : relFilter;

  const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
  const untilMs = until ? new Date(`${until}T23:59:59`).getTime() : null;

  const filtered = useMemo(
    () =>
      (graph?.edges ?? []).filter(
        (e) =>
          (relFilter.length === 0 || relFilter.includes(e.rel_type)) &&
          (confidence === "all" || e.confidence === confidence) &&
          overlaps(e, Number.isNaN(fromMs ?? NaN) ? null : fromMs, Number.isNaN(untilMs ?? NaN) ? null : untilMs),
      ),
    [graph, relFilter, confidence, fromMs, untilMs],
  );

  const cellEdges = (row: string, col: string) =>
    filtered.filter(
      (e) =>
        (direction !== "in" && e.from_id === row && e.to_id === col) ||
        (direction !== "out" && e.from_id === col && e.to_id === row),
    );

  const pairCount = (row: string, col: string) => cellEdges(row, col).length;
  const totalPairs = ids.length * (ids.length - 1);
  let connectedPairs = 0;
  for (const r of ids) for (const c of ids) if (r !== c && pairCount(r, c) > 0) connectedPairs += 1;

  const cellDetail = cell ? cellEdges(cell.row, cell.col) : [];
  const toggleRel = (r: string) =>
    setRelFilter((rs) => (rs.includes(r) ? rs.filter((x) => x !== r) : [...rs, r]));

  const exportCsv = () => {
    const headers = ["from_id", "from_name", "to_id", "to_name", "rel_type", "direction_vs_row", "start_date", "end_date", "confidence", "source", "note"];
    const rows: Array<Array<unknown>> = [];
    for (const row of ids) {
      for (const col of ids) {
        if (row === col) continue;
        for (const e of cellEdges(row, col)) {
          rows.push([
            e.from_id,
            nameOf(e.from_id),
            e.to_id,
            nameOf(e.to_id),
            e.rel_type,
            e.from_id === row ? "row_to_col" : "col_to_row",
            e.start_date ?? "",
            e.end_date ?? "",
            e.confidence,
            e.source,
            e.note ?? "",
          ]);
        }
      }
    }
    downloadCsv("networker-matrix.csv", headers, rows);
  };

  const runCompare = async (kind: "common" | "path" | "directors" | "shared") => {
    if (!cmpA || !cmpB || cmpA === cmpB) {
      setCmpErr("Pick two different entities to compare.");
      return;
    }
    setCmpErr("");
    setCmpLoading(true);
    try {
      if (kind === "common") {
        const g = await api.common(cmpA, cmpB);
        setCmp({ label: "Common connections", nodes: g.nodes, edges: [], note: "Entities directly adjacent to both — one hop each, not relationships between A and B." });
      } else if (kind === "path") {
        const g = await api.path(cmpA, cmpB);
        const hops = g.edges.length;
        setCmp({
          label: "Shortest path",
          nodes: g.nodes,
          edges: g.edges,
          note: hops === 0 ? "No path found." : `Indirect connection over ${hops} hop${hops === 1 ? "" : "s"} — not a direct relationship.`,
        });
      } else if (kind === "directors") {
        const aNode = graph?.nodes.find((n) => n.id === cmpA);
        const bNode = graph?.nodes.find((n) => n.id === cmpB);
        if (aNode?.label !== "Organization" || bNode?.label !== "Organization") {
          setCmpErr("Shared directors needs two organizations — common connections works for any pair.");
          return;
        }
        const g = await api.boardOverlap([cmpA, cmpB]);
        const people = g.nodes.filter((n) => n.label === "Person");
        setCmp({ label: "Shared directors", nodes: people, edges: g.edges, note: "Board roles across the two organizations — highlighted names sit on both boards.", pair: [cmpA, cmpB] });
      } else {
        const g = await api.sharedEmployment(cmpA, cmpB);
        setCmp({ label: "Shared employment", nodes: g.nodes, edges: g.edges, note: "People who have worked at / served both." });
      }
    } catch (e) {
      setCmpErr(e instanceof Error ? e.message : "Comparison failed");
    } finally {
      setCmpLoading(false);
    }
  };

  return (
    <main className="nw-main nw-explore">
      <div className="explorer hier">
        <section className="explorer-center" aria-label="Relationship matrix">
          <div className="explorer-toolbar">
            <strong>Matrix</strong>
            <span className="tiny mono">
              {ids.length} entit{ids.length === 1 ? "y" : "ies"} · {filtered.length} relationships in view · {connectedPairs}/{totalPairs} ordered pairs connected
            </span>
            <span className="grow" />
            <button className="btn-sm" onClick={exportCsv} disabled={filtered.length === 0} title="Download the filtered relationships as CSV">
              <Download size={13} /> CSV
            </button>
          </div>

          <div className="explorer-canvas">
            {ids.length === 0 ? (
              <div className="explorer-tree">
                <EmptyState text="Add up to 12 entities on the left to build the matrix." />
              </div>
            ) : loading ? (
              <div className="explorer-tree"><p className="empty">Loading relationships…</p></div>
            ) : err ? (
              <div className="explorer-tree"><ErrorState message={err} /></div>
            ) : (
              <div className="dtable-wrap">
                <table className="dtable matrix-table">
                  <thead>
                    <tr>
                      <th className="matrix-corner">Row → Col</th>
                      {ids.map((id) => (
                        <th key={id} title={id}>{nameOf(id)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ids.map((row) => (
                      <tr key={row}>
                        <th className="matrix-rowhead" title={row}>{nameOf(row)}</th>
                        {ids.map((col) => {
                          if (row === col) return <td key={col} className="matrix-self">—</td>;
                          const es = cellEdges(row, col);
                          const active = cell?.row === row && cell?.col === col;
                          return (
                            <td key={col} className={active ? "selected" : undefined}>
                              {es.length === 0 ? (
                                <span className="tiny" title="No stored relationship under the active filters — not proof that none exists.">·</span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn-sm btn-ghost matrix-cell"
                                  onClick={() => setCell(active ? null : { row, col })}
                                  title={`${es.length} relationship${es.length === 1 ? "" : "s"} — inspect`}
                                >
                                  {es.slice(0, 2).map((e) => (
                                    <span key={e.id} className="badge b-type-Organization mono">
                                      {e.from_id === row ? "→" : "←"} {e.rel_type}
                                    </span>
                                  ))}
                                  {es.length > 2 && <span className="tiny">+{es.length - 2}</span>}
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="explorer-status">
            <span>Empty cell = no stored relationship under active filters — never proof of none</span>
            {relFilter.length > 0 && <span>Types: {relFilter.join(", ")}</span>}
            <span>Direction: {direction === "both" ? "both" : direction === "out" ? "row → col" : "col → row"}</span>
          </div>
        </section>

        <aside className="explorer-panel explorer-right" aria-label="Matrix controls and inspector">
          <div className="insp-section">
            <h4>Entities · {ids.length}/{MAX_ENTITIES}</h4>
            <NodePicker label="Add entity" value={null} onPick={(n) => { if (n) addEntity(n); }} />
            {ids.length > 0 && (
              <ul className="list">
                {ids.map((id) => (
                  <li key={id}>
                    <span className="grow"><strong>{nameOf(id)}</strong></span>
                    <button type="button" className="btn-sm btn-ghost" onClick={() => { setIds((xs) => xs.filter((x) => x !== id)); setCell((c) => (c && (c.row === id || c.col === id) ? null : c)); }} title="Remove">
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {ids.length > 0 && (
              <button type="button" className="btn-sm mt" onClick={() => { setIds([]); setCmp(null); }}>Clear comparison</button>
            )}
            {err && <div className="err mt">{err}</div>}
          </div>

          <div className="insp-section">
            <h4>Filters</h4>
            <div className="row wrap">
              <button type="button" className="chip" aria-pressed={direction === "both"} onClick={() => setDirection("both")} title="Both directions">
                <ArrowLeftRight size={13} /> Both
              </button>
              <button type="button" className="chip" aria-pressed={direction === "out"} onClick={() => setDirection("out")} title="Row → column only">
                <ArrowRight size={13} /> Out
              </button>
              <button type="button" className="chip" aria-pressed={direction === "in"} onClick={() => setDirection("in")} title="Column → row only">
                <ArrowLeft size={13} /> In
              </button>
            </div>
            <div className="row wrap mt">
              {(["all", "verified", "inferred", "unconfirmed"] as const).map((c) => (
                <button key={c} type="button" className="chip" aria-pressed={confidence === c} onClick={() => setConfidence(c)}>
                  {c}
                </button>
              ))}
            </div>
            <div className="row wrap mt">
              <div>
                <label className="flabel">From</label>
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div>
                <label className="flabel">Until</label>
                <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              </div>
            </div>
            {relTypesPresent.length > 0 && (
              <>
                <h4 className="mt">Relationship types</h4>
                {relTypesPresent.map((r) => (
                  <label key={r} className="checkline">
                    <input type="checkbox" checked={relFilter.length === 0 || relFilter.includes(r)} onChange={() => toggleRel(r)} /> <span className="mono">{r}</span>
                  </label>
                ))}
              </>
            )}
          </div>

          <div className="insp-section">
            <h4>Compare a pair</h4>
            <div className="row wrap">
              <select value={cmpA} onChange={(e) => setCmpA(e.target.value)} style={{ flex: 1, minWidth: 120, font: "inherit", padding: 6, borderRadius: 6 }}>
                <option value="">A…</option>
                {ids.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
              </select>
              <select value={cmpB} onChange={(e) => setCmpB(e.target.value)} style={{ flex: 1, minWidth: 120, font: "inherit", padding: 6, borderRadius: 6 }}>
                <option value="">B…</option>
                {ids.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
              </select>
            </div>
            <div className="row wrap mt">
              <button className="btn-sm" disabled={cmpLoading} onClick={() => runCompare("common")}>Common</button>
              <button className="btn-sm" disabled={cmpLoading} onClick={() => runCompare("path")}>Path</button>
              <button className="btn-sm" disabled={cmpLoading} onClick={() => runCompare("directors")}>Directors</button>
              <button className="btn-sm" disabled={cmpLoading} onClick={() => runCompare("shared")}>Shared work</button>
            </div>
            {cmpErr && <div className="err mt">{cmpErr}</div>}
            {cmpLoading && <p className="empty">Comparing…</p>}
            {cmp && !cmpLoading && (
              <div className="mt">
                <p><strong>{cmp.label}</strong> <span className="tiny">{cmp.note}</span></p>
                {cmp.nodes.length === 0 && cmp.edges.length === 0 ? (
                  <p className="empty">Nothing found.</p>
                ) : cmp.label === "Shared directors" && cmp.pair ? (
                  (() => {
                    const [pa, pb] = cmp.pair;
                    const orgsOf = (pid: string) => new Set(cmp.edges.filter((e) => e.from_id === pid).map((e) => e.to_id));
                    const shared = cmp.nodes.filter((n) => orgsOf(n.id).has(pa) && orgsOf(n.id).has(pb));
                    const single = cmp.nodes.filter((n) => !(orgsOf(n.id).has(pa) && orgsOf(n.id).has(pb)));
                    const row = (n: (typeof cmp.nodes)[number], badge: string) => (
                      <li key={n.id}>
                        <span className={`badge b-type-${n.label ?? "Concept"}`}>{badge}</span>
                        <span className="grow">{n.name}</span>
                      </li>
                    );
                    return (
                      <>
                        {shared.length > 0 && (
                          <>
                            <p className="tiny mt">On both boards · {shared.length}</p>
                            <ul className="list">{shared.slice(0, 12).map((n) => row(n, n.label ?? "?"))}</ul>
                          </>
                        )}
                        {single.length > 0 && (
                          <>
                            <p className="tiny mt">On one board only · {single.length}</p>
                            <ul className="list">{single.slice(0, 12).map((n) => row(n, "other"))}</ul>
                          </>
                        )}
                      </>
                    );
                  })()
                ) : (
                  <ul className="list">
                    {cmp.nodes.slice(0, 12).map((n) => (
                      <li key={n.id}>
                        <span className={`badge b-type-${n.label ?? "Concept"}`}>{n.label ?? "?"}</span>
                        <span className="grow">{n.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {cmp.nodes.length > 12 && cmp.label !== "Shared directors" && <p className="tiny">Showing 12 of {cmp.nodes.length}.</p>}
              </div>
            )}
          </div>

          <div className="insp-section">
            <h4>{cell ? `Cell: ${nameOf(cell.row)} × ${nameOf(cell.col)}` : "Cell inspector"}</h4>
            {!cell ? (
              <p className="empty">Click a cell to inspect every stored relationship between the pair — none are hidden.</p>
            ) : cellDetail.length === 0 ? (
              <p className="empty">No stored relationships under the active filters.</p>
            ) : (
              cellDetail.map((e) => (
                <div key={e.id} className="mt" style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                  <p>
                    <span className="badge b-type-Organization mono">{e.from_id === cell.row ? "→" : "←"} {e.rel_type}</span>{" "}
                    <span className={`badge ${e.confidence === "verified" ? "b-verified" : e.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                      {e.confidence}
                    </span>
                  </p>
                  <dl className="kv">
                    <div style={{ display: "contents" }}>
                      <dt>From → to</dt>
                      <dd className="mono tiny">{e.from_id} → {e.to_id}</dd>
                    </div>
                    <div style={{ display: "contents" }}>
                      <dt>Period</dt>
                      <dd>{e.start_date ? new Date(e.start_date).toLocaleDateString() : "—"} → {e.end_date ? new Date(e.end_date).toLocaleDateString() : "no end recorded"}</dd>
                    </div>
                    {e.note && (
                      <div style={{ display: "contents" }}>
                        <dt>Note</dt>
                        <dd>{e.note}</dd>
                      </div>
                    )}
                  </dl>
                  <EvidenceRefs ids={[e.source]} />
                  <div className="row wrap mt">
                    {(() => {
                      const a = graph?.nodes.find((n) => n.id === e.from_id);
                      const b = graph?.nodes.find((n) => n.id === e.to_id);
                      const ha = a ? profileHrefFor(a.label, a.id) : null;
                      const hb = b ? profileHrefFor(b.label, b.id) : null;
                      return (
                        <>
                          {ha && <Link className="btn-sm btn" href={ha}>From profile →</Link>}
                          {hb && <Link className="btn-sm btn" href={hb}>To profile →</Link>}
                          <Link className="btn-sm btn" href={`/?node=${e.from_id}`}>Graph →</Link>
                          {b?.label === "Organization" && <Link className="btn-sm btn" href={`/org/${b.id}/hierarchy`}>Hierarchy →</Link>}
                          <Link className="btn-sm btn" href={`/timeline?node=${e.from_id}`}>Timeline →</Link>
                        </>
                      );
                    })()}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
