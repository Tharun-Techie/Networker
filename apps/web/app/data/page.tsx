"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, X } from "lucide-react";
import { NODE_TYPES, REL_CATEGORIES } from "@networker/shared";
import { profileHrefFor } from "@/components/EntityIndex";
import EvidenceRefs from "@/components/EvidenceRefs";
import { downloadCsv } from "@/lib/csv";
import NodePicker from "@/components/NodePicker";
import DataExplorer, { loadTablePageSize, type ExplorerColumn, type SortSpec } from "@/components/DataExplorer";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { api, type EntityRow, type GraphNode, type RelationshipRow } from "@/lib/api";

type Tab = "entities" | "relationships";

const KNOWN_ATTRS = ["profession", "designation", "industry", "location", "kind", "address"];

function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

function keyAttrs(attrs: Record<string, unknown>): string {
  return KNOWN_ATTRS.filter((k) => k !== "location" && attrs[k] !== undefined && attrs[k] !== "")
    .slice(0, 3)
    .map((k) => `${k}: ${String(attrs[k])}`)
    .join(" · ");
}

/** Fetch every page of a listing (bounded by the server working set). */
async function fetchAll<T>(
  fetchPage: (page: number, pageSize: number) => Promise<{ rows: T[]; total: number }>,
): Promise<T[]> {
  const out: T[] = [];
  let page = 1;
  for (;;) {
    const r = await fetchPage(page, 100);
    out.push(...r.rows);
    if (out.length >= r.total || r.rows.length === 0 || out.length >= 5000) break;
    page += 1;
  }
  return out;
}

/**
 * Data explorer (V6): server-side search, filters, stable multi-sort and
 * pagination over entities and relationships, with selection, CSV export
 * and cross-navigation. Nothing is fabricated; empty means no stored rows.
 */
export default function DataPage() {
  const [tab, setTab] = useState<Tab>("entities");
  return (
    <main className="nw-main nw-explore">
      <div className="explorer">
        <section className="explorer-center" aria-label="Data explorer">
          <div className="explorer-toolbar">
            <strong>Data</strong>
            <div className="row" role="tablist" aria-label="Dataset">
              {(["entities", "relationships"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  className="chip"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  {t === "entities" ? "Entities" : "Relationships"}
                </button>
              ))}
            </div>
          </div>
          <div className="explorer-canvas" style={{ display: "block", overflowY: "auto" }}>
            <div style={{ padding: 12 }}>
              {tab === "entities" ? <EntitiesTab /> : <RelationshipsTab />}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function useQueryState<T extends Record<string, string | number | undefined>>(initial: T) {
  const [q, setQ] = useState<T>(initial);
  const set = (patch: Partial<T>) => setQ((prev) => ({ ...prev, ...patch, page: 1 }) as T);
  const resetPage = () => setQ((prev) => ({ ...prev, page: 1 }));
  return { q, set, resetPage, setRaw: setQ };
}

function EntitiesTab() {
  const { q, set, resetPage, setRaw } = useQueryState({
    search: "",
    label: "",
    location: "",
    minRels: undefined as number | undefined,
    sort: "name",
    dir: "asc",
    page: 1,
    pageSize: loadTablePageSize("entities", 25),
  });
  const sortSpec: SortSpec[] = useMemo(() => sortSpecFor(q.sort, q.dir), [q.sort, q.dir]);
  const [data, setData] = useState<{ rows: EntityRow[]; total: number; truncated: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);

  const fetchPage = useCallback(
    (page: number, pageSize: number) =>
      api.entities({ search: q.search || undefined, label: q.label || undefined, location: q.location || undefined, minRels: q.minRels, sort: q.sort, dir: q.dir, page, pageSize }),
    [q.search, q.label, q.location, q.minRels, q.sort, q.dir],
  );

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErr("");
    fetchPage(q.page, q.pageSize)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) {
          setData(null);
          setErr(e instanceof Error ? e.message : "Failed to load entities");
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [fetchPage, q.page, q.pageSize]);

  const columns: ExplorerColumn<EntityRow>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Name",
        sortable: true,
        render: (r) => {
          const href = profileHrefFor(r.label, r.id);
          return href ? (
            <Link href={href}><strong>{r.name}</strong></Link>
          ) : (
            <strong>{r.name}</strong>
          );
        },
        exportValue: (r) => r.name,
      },
      {
        key: "type",
        header: "Type",
        render: (r) => <span className={`badge b-type-${r.label ?? "Concept"}`}>{r.label ?? "?"}</span>,
        exportValue: (r) => r.label ?? "",
      },
      {
        key: "aliases",
        header: "Aliases",
        render: (r) => (r.aliases.length > 0 ? <span className="tiny">{r.aliases.slice(0, 2).join("; ")}{r.aliases.length > 2 ? ` +${r.aliases.length - 2}` : ""}</span> : <span className="tiny">—</span>),
        exportValue: (r) => r.aliases.join("; "),
      },
      {
        key: "location",
        header: "Location",
        sortable: true,
        render: (r) => r.location ?? <span className="tiny">—</span>,
        exportValue: (r) => r.location ?? "",
      },
      {
        key: "attrs",
        header: "Key attributes",
        render: (r) => {
          const s = keyAttrs(r.attributes);
          return s ? <span className="tiny">{s}</span> : <span className="tiny">—</span>;
        },
        exportValue: (r) => keyAttrs(r.attributes),
      },
      {
        key: "rels",
        header: "Rels",
        numeric: true,
        sortable: true,
        render: (r) => <span title={`${r.verifiedCount} verified`}>{r.relCount}</span>,
        exportValue: (r) => r.relCount,
      },
      {
        key: "verified",
        header: "Verified",
        numeric: true,
        render: (r) => r.verifiedCount,
        exportValue: (r) => r.verifiedCount,
      },
      {
        key: "notes",
        header: "Notes",
        numeric: true,
        render: (r) => r.notesCount,
        exportValue: (r) => r.notesCount,
      },
      {
        key: "added",
        header: "Added",
        sortable: true,
        render: (r) => <span className="tiny">{r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"}</span>,
        exportValue: (r) => r.created_at ?? "",
      },
      {
        key: "id",
        header: "ID",
        defaultVisible: false,
        render: (r) => <span className="mono tiny">{r.id}</span>,
        exportValue: (r) => r.id,
      },
    ],
    [],
  );

  const doExport = async (rows: EntityRow[], name: string, cols: ExplorerColumn<EntityRow>[]) => {
    downloadCsv(
      name,
      cols.map((c) => c.header),
      rows.map((r) => cols.map((c) => c.exportValue(r))),
    );
  };

  const doExportRel = async (rows: RelationshipRow[], name: string, cols: ExplorerColumn<RelationshipRow>[]) => {
    downloadCsv(
      name,
      cols.map((c) => c.header),
      rows.map((r) => cols.map((c) => c.exportValue(r))),
    );
  };

  const openRow = data?.rows.find((r) => r.id === openId) ?? null;

  return (
    <div className="explorer-grid" style={{ gridTemplateColumns: "280px minmax(0, 1fr)" }}>
      <div className="side-stack">
        <div className="card">
          <h4>Search & filters</h4>
          <input value={q.search} onChange={(e) => set({ search: e.target.value })} placeholder="Name or alias…" style={{ width: "100%" }} />
          <div className="mt">
            <label className="flabel">Type</label>
            <select value={q.label} onChange={(e) => set({ label: e.target.value })} style={{ font: "inherit", padding: 6, borderRadius: 6, width: "100%" }}>
              <option value="">All types</option>
              {NODE_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="mt">
            <label className="flabel">Location contains</label>
            <input value={q.location} onChange={(e) => set({ location: e.target.value })} placeholder="e.g. Mumbai" style={{ width: "100%" }} />
          </div>
          <div className="mt">
            <label className="flabel">Min relationships</label>
            <input type="number" min={0} value={q.minRels ?? ""} onChange={(e) => set({ minRels: e.target.value === "" ? undefined : Number(e.target.value) })} style={{ width: "100%" }} />
          </div>
          <div className="mt">
            <button
              className="btn-sm"
              onClick={() => {
                setRaw({ search: "", label: "", location: "", minRels: undefined, sort: "name", dir: "asc", page: 1, pageSize: q.pageSize });
                setSelection(new Set());
              }}
            >
              Clear filters
            </button>
          </div>
          {data?.truncated && <p className="tiny mt">Working-set limit reached — refine filters to see the rest.</p>}
        </div>
        <div className="card">
          <h4>Selection</h4>
          {openRow ? (
            <>
              <p><strong>{openRow.name}</strong> <span className={`badge b-type-${openRow.label ?? "Concept"}`}>{openRow.label ?? "?"}</span></p>
              <dl className="kv">
                <div style={{ display: "contents" }}><dt>Relationships</dt><dd>{openRow.relCount} ({openRow.verifiedCount} verified)</dd></div>
                <div style={{ display: "contents" }}><dt>Notes</dt><dd>{openRow.notesCount}</dd></div>
                {openRow.location && (<div style={{ display: "contents" }}><dt>Location</dt><dd>{openRow.location}</dd></div>)}
              </dl>
              <div className="row wrap mt">
                {(() => {
                  const href = profileHrefFor(openRow.label, openRow.id);
                  return href ? <Link className="btn-sm btn" href={href}>Profile →</Link> : null;
                })()}
                <Link className="btn-sm btn" href={`/?node=${openRow.id}`}>Graph →</Link>
                {openRow.label === "Organization" && <Link className="btn-sm btn" href={`/org/${openRow.id}/hierarchy`}>Hierarchy →</Link>}
                <Link className="btn-sm btn" href={`/timeline?node=${openRow.id}`}>Timeline →</Link>
                <Link className="btn-sm btn" href={`/matrix?ids=${encodeURIComponent(openRow.id)}`}>Matrix →</Link>
              </div>
              <div className="mt">
                <button type="button" className="btn-sm btn-ghost" onClick={() => setOpenId(null)}>Close</button>
              </div>
            </>
          ) : (
            <p className="empty">Click a row to inspect it and jump to profiles, graphs, timelines or the matrix.</p>
          )}
        </div>
      </div>
      <div className="side-stack" style={{ minWidth: 0 }}>
        {loading ? (
          <LoadingState text="Loading entities…" />
        ) : err || !data ? (
          <ErrorState message={err || "Failed to load"} onRetry={() => resetPage()} />
        ) : (
          <DataExplorer<EntityRow>
            storageKey="entities"
            columns={columns}
            rows={data.rows}
            rowKey={(r) => r.id}
            total={data.total}
            page={q.page}
            pageSize={q.pageSize}
            onPage={(page) => setRaw({ ...q, page })}
            onPageSize={(size) => setRaw({ ...q, pageSize: size, page: 1 })}
            sort={sortSpec}
            onSort={(s) => set({ sort: s.map((x) => x.key).join(",") || "name", dir: s.map((x) => x.dir).join(",") || "asc" })}
            selection={selection}
            onToggleRow={(k) => setSelection((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
            onTogglePage={(select) => setSelection((s) => { const n = new Set(s); for (const r of data.rows) { if (select) n.add(r.id); else n.delete(r.id); } return n; })}
            onSelectMatching={async () => {
              if (data.total > 1000) return;
              const all = await fetchAll<EntityRow>((page, pageSize) => api.entities({ search: q.search || undefined, label: q.label || undefined, location: q.location || undefined, minRels: q.minRels, sort: q.sort, dir: q.dir, page, pageSize }));
              setSelection(new Set(all.map((r) => r.id)));
            }}
            matchingCount={data.total}
            onExportFiltered={async () => {
              const all = await fetchAll<EntityRow>((page, pageSize) => api.entities({ search: q.search || undefined, label: q.label || undefined, location: q.location || undefined, minRels: q.minRels, sort: q.sort, dir: q.dir, page, pageSize }));
              doExport(all, "networker-entities.csv", columns.filter((c) => c.defaultVisible !== false));
            }}
            onExportSelected={async () => {
              const all = await fetchAll<EntityRow>((page, pageSize) => api.entities({ search: q.search || undefined, label: q.label || undefined, location: q.location || undefined, minRels: q.minRels, sort: q.sort, dir: q.dir, page, pageSize }));
              doExport(all.filter((r) => selection.has(r.id)), "networker-entities-selected.csv", columns.filter((c) => c.defaultVisible !== false));
            }}
            onRowOpen={(r) => setOpenId(r.id)}
            emptyText="No entities match these filters."
          />
        )}
      </div>
    </div>
  );
}

function RelationshipsTab() {
  const [endpoint, setEndpoint] = useState<GraphNode | null>(null);
  const { q, set, resetPage, setRaw } = useQueryState({
    search: "",
    rel: "",
    confidence: "",
    endpointDir: "",
    dateFrom: "",
    dateTo: "",
    onlyDated: "",
    sort: "type",
    dir: "asc",
    page: 1,
    pageSize: loadTablePageSize("relationships", 25),
  });
  const sortSpec: SortSpec[] = useMemo(() => sortSpecFor(q.sort, q.dir), [q.sort, q.dir]);
  const [data, setData] = useState<{ rows: RelationshipRow[]; total: number; truncated: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);

  const fetchPage = useCallback(
    (page: number, pageSize: number) =>
      api.relationships({
        search: q.search || undefined,
        rel: q.rel || undefined,
        confidence: (q.confidence || undefined) as "verified" | "inferred" | "unconfirmed" | undefined,
        endpoint: endpoint?.id,
        endpointDir: (q.endpointDir || undefined) as "out" | "in" | undefined,
        dateFrom: q.dateFrom || undefined,
        dateTo: q.dateTo || undefined,
        onlyDated: q.onlyDated || undefined,
        sort: q.sort,
        dir: q.dir,
        page,
        pageSize,
      }),
    [q.search, q.rel, q.confidence, endpoint, q.endpointDir, q.dateFrom, q.dateTo, q.onlyDated, q.sort, q.dir],
  );

  useEffect(() => {
    let live = true;
    setLoading(true);
    setErr("");
    fetchPage(q.page, q.pageSize)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) {
          setData(null);
          setErr(e instanceof Error ? e.message : "Failed to load relationships");
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [fetchPage, q.page, q.pageSize]);

  const columns: ExplorerColumn<RelationshipRow>[] = useMemo(
    () => [
      {
        key: "from",
        header: "From",
        render: (r) => {
          const href = profileHrefFor(r.from_label, r.from_id);
          return href ? <Link href={href}><strong>{r.from_name}</strong></Link> : <strong>{r.from_name}</strong>;
        },
        exportValue: (r) => `${r.from_name} [${r.from_id}]`,
      },
      {
        key: "rel",
        header: "Relationship",
        sortable: true,
        render: (r) => <span className="badge b-type-Organization mono">{r.rel_type}</span>,
        exportValue: (r) => r.rel_type,
      },
      {
        key: "to",
        header: "To",
        render: (r) => {
          const href = profileHrefFor(r.to_label, r.to_id);
          return href ? <Link href={href}><strong>{r.to_name}</strong></Link> : <strong>{r.to_name}</strong>;
        },
        exportValue: (r) => `${r.to_name} [${r.to_id}]`,
      },
      {
        key: "dates",
        header: "Period",
        sortable: true,
        render: (r) => <span className="tiny">{fmtDate(r.start_date)} → {r.end_date ? fmtDate(r.end_date) : "—"}</span>,
        exportValue: (r) => `${r.start_date ?? ""} -> ${r.end_date ?? ""}`,
      },
      {
        key: "confidence",
        header: "Confidence",
        sortable: true,
        render: (r) => (
          <span className={`badge ${r.confidence === "verified" ? "b-verified" : r.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
            {r.confidence}
          </span>
        ),
        exportValue: (r) => r.confidence,
      },
      {
        key: "verifiedBy",
        header: "Verified by",
        render: (r) => (r.last_verified_by ? <span className="tiny">{r.last_verified_by}</span> : <span className="tiny">—</span>),
        exportValue: (r) => r.last_verified_by ?? "",
      },
      {
        key: "source",
        header: "Source",
        render: (r) => (
          <span className="mono tiny" title={r.source}>
            {r.source.slice(0, 8)}{r.evidenceCount > 0 ? " · doc" : ""}
          </span>
        ),
        exportValue: (r) => r.source,
      },
      {
        key: "note",
        header: "Note",
        render: (r) => (r.note ? <span className="tiny">{r.note.length > 60 ? `${r.note.slice(0, 60)}…` : r.note}</span> : <span className="tiny">—</span>),
        exportValue: (r) => r.note ?? "",
      },
    ],
    [],
  );

  const doExport = async (rows: RelationshipRow[], name: string, cols: ExplorerColumn<RelationshipRow>[]) => {
    const headers = cols.map((c) => c.header);
    downloadCsv(name, headers, rows.map((r) => cols.map((c) => c.exportValue(r))));
  };
  const baseParams = () => ({
    search: q.search || undefined,
    rel: q.rel || undefined,
    confidence: (q.confidence || undefined) as "verified" | "inferred" | "unconfirmed" | undefined,
    endpoint: endpoint?.id,
    endpointDir: (q.endpointDir || undefined) as "out" | "in" | undefined,
    dateFrom: q.dateFrom || undefined,
    dateTo: q.dateTo || undefined,
    onlyDated: q.onlyDated || undefined,
    sort: q.sort,
    dir: q.dir,
  });

  const openRow = data?.rows.find((r) => r.id === openId) ?? null;

  return (
    <div className="explorer-grid" style={{ gridTemplateColumns: "280px minmax(0, 1fr)" }}>
      <div className="side-stack">
        <div className="card">
          <h4>Search & filters</h4>
          <input value={q.search} onChange={(e) => set({ search: e.target.value })} placeholder="Type, names, source…" style={{ width: "100%" }} />
          <div className="mt">
            <label className="flabel">Relationship type</label>
            <select value={q.rel} onChange={(e) => set({ rel: e.target.value })} style={{ font: "inherit", padding: 6, borderRadius: 6, width: "100%" }}>
              <option value="">All types</option>
              {Object.entries(REL_CATEGORIES).map(([cat, rels]) => (
                <optgroup key={cat} label={cat}>
                  {(rels as readonly string[]).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="mt">
            <label className="flabel">Confidence</label>
            <select value={q.confidence} onChange={(e) => set({ confidence: e.target.value })} style={{ font: "inherit", padding: 6, borderRadius: 6, width: "100%" }}>
              <option value="">Any</option>
              <option value="verified">verified</option>
              <option value="inferred">inferred</option>
              <option value="unconfirmed">unconfirmed</option>
            </select>
          </div>
          <div className="mt">
            <NodePicker label="Endpoint entity" value={endpoint} onPick={(n) => { setEndpoint(n); setRaw((prev) => ({ ...prev, page: 1 })); }} />
            {endpoint && (
              <div className="row wrap mt">
                {(["", "out", "in"] as const).map((d) => (
                  <button key={d} type="button" className="chip" aria-pressed={q.endpointDir === d} onClick={() => set({ endpointDir: d })} title={d === "" ? "Both directions" : d === "out" ? "Endpoint is the source" : "Endpoint is the target"}>
                    {d === "" ? "both" : d}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="row wrap mt">
            <div>
              <label className="flabel">From</label>
              <input type="date" value={q.dateFrom} onChange={(e) => set({ dateFrom: e.target.value })} />
            </div>
            <div>
              <label className="flabel">Until</label>
              <input type="date" value={q.dateTo} onChange={(e) => set({ dateTo: e.target.value })} />
            </div>
          </div>
          <label className="checkline mt">
            <input type="checkbox" checked={q.onlyDated === "true"} onChange={(e) => set({ onlyDated: e.target.checked ? "true" : "" })} /> Only dated
          </label>
          <div className="mt">
            <button
              className="btn-sm"
              onClick={() => {
                setRaw({ search: "", rel: "", confidence: "", endpointDir: "", dateFrom: "", dateTo: "", onlyDated: "", sort: "type", dir: "asc", page: 1, pageSize: q.pageSize });
                setEndpoint(null);
                setSelection(new Set());
              }}
            >
              Clear filters
            </button>
          </div>
          {data?.truncated && <p className="tiny mt">Working-set limit reached — refine filters to see the rest.</p>}
        </div>
        <div className="card">
          <h4>Relationship</h4>
          {!openRow ? (
            <p className="empty">Click a row to inspect it and evidence.</p>
          ) : (
            <>
              <p>
                <span className="badge b-type-Organization mono">{openRow.rel_type}</span>{" "}
                <span className={`badge ${openRow.confidence === "verified" ? "b-verified" : openRow.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                  {openRow.confidence}
                </span>
              </p>
              <dl className="kv">
                <div style={{ display: "contents" }}><dt>From</dt><dd>{openRow.from_name}</dd></div>
                <div style={{ display: "contents" }}><dt>To</dt><dd>{openRow.to_name}</dd></div>
                <div style={{ display: "contents" }}><dt>Period</dt><dd>{fmtDate(openRow.start_date)} → {openRow.end_date ? fmtDate(openRow.end_date) : "no end recorded"}</dd></div>
                {openRow.note && (<div style={{ display: "contents" }}><dt>Note</dt><dd>{openRow.note}</dd></div>)}
                {openRow.last_verified_by && (<div style={{ display: "contents" }}><dt>Verified by</dt><dd>{openRow.last_verified_by}</dd></div>)}
              </dl>
              <h4 className="mt">Evidence</h4>
              <EvidenceRefs ids={[openRow.source]} />
              <div className="row wrap mt">
                {(() => {
                  const a = profileHrefFor(openRow.from_label, openRow.from_id);
                  const b = profileHrefFor(openRow.to_label, openRow.to_id);
                  return (
                    <>
                      {a && <Link className="btn-sm btn" href={a}>From profile →</Link>}
                      {b && <Link className="btn-sm btn" href={b}>To profile →</Link>}
                      <Link className="btn-sm btn" href={`/?node=${openRow.from_id}`}>Graph →</Link>
                      {openRow.to_label === "Organization" && <Link className="btn-sm btn" href={`/org/${openRow.to_id}/hierarchy`}>Hierarchy →</Link>}
                      <Link className="btn-sm btn" href={`/timeline?node=${openRow.from_id}`}>Timeline →</Link>
                    </>
                  );
                })()}
              </div>
              <div className="mt">
                <button type="button" className="btn-sm btn-ghost" onClick={() => setOpenId(null)}>Close</button>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="side-stack" style={{ minWidth: 0 }}>
        {loading ? (
          <LoadingState text="Loading relationships…" />
        ) : err || !data ? (
          <ErrorState message={err || "Failed to load"} onRetry={() => resetPage()} />
        ) : (
          <DataExplorer<RelationshipRow>
            storageKey="relationships"
            columns={columns}
            rows={data.rows}
            rowKey={(r) => r.id}
            total={data.total}
            page={q.page}
            pageSize={q.pageSize}
            onPage={(page) => setRaw({ ...q, page })}
            onPageSize={(size) => setRaw({ ...q, pageSize: size, page: 1 })}
            sort={sortSpec}
            onSort={(s) => set({ sort: s.map((x) => x.key).join(",") || "type", dir: s.map((x) => x.dir).join(",") || "asc" })}
            selection={selection}
            onToggleRow={(k) => setSelection((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
            onTogglePage={(select) => setSelection((s) => { const n = new Set(s); for (const r of data.rows) { if (select) n.add(r.id); else n.delete(r.id); } return n; })}
            onSelectMatching={async () => {
              if (data.total > 1000) return;
              const all = await fetchAll<RelationshipRow>((page, pageSize) => api.relationships({ ...baseParams(), page, pageSize }));
              setSelection(new Set(all.map((r) => r.id)));
            }}
            matchingCount={data.total}
            onExportFiltered={async () => {
              const all = await fetchAll<RelationshipRow>((page, pageSize) => api.relationships({ ...baseParams(), page, pageSize }));
              doExportRel(all, "networker-relationships.csv", columns.filter((c) => c.defaultVisible !== false));
            }}
            onExportSelected={async () => {
              const all = await fetchAll<RelationshipRow>((page, pageSize) => api.relationships({ ...baseParams(), page, pageSize }));
              doExportRel(all.filter((r) => selection.has(r.id)), "networker-relationships-selected.csv", columns.filter((c) => c.defaultVisible !== false));
            }}
            onRowOpen={(r) => setOpenId(r.id)}
            emptyText="No relationships match these filters."
          />
        )}
      </div>
    </div>
  );
}

function sortSpecFor(sort: string, dir: string) {
  return (sort || "")
    .split(",")
    .filter(Boolean)
    .map((key, i) => ({ key, dir: ((dir || "").split(",")[i] || (dir || "").split(",").at(-1) || "asc") as "asc" | "desc" }));
}
