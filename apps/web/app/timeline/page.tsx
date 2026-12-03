"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Plus, X } from "lucide-react";
import { REL_CATEGORIES } from "@networker/shared";
import EvidenceRefs from "@/components/EvidenceRefs";
import { profileHrefFor } from "@/components/EntityIndex";
import NodePicker from "@/components/NodePicker";
import TimelineCanvas, { type EventCategory, type TimelineEvent } from "@/components/TimelineCanvas";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { api, type GraphNode, type TimelineItem } from "@/lib/api";

const REL2CAT: Record<string, EventCategory> = {};
for (const [cat, rels] of Object.entries(REL_CATEGORIES)) {
  for (const r of rels as readonly string[]) REL2CAT[r] = cat as EventCategory;
}

interface EntityTimelines {
  id: string;
  name: string;
  label?: string;
  dated: TimelineEvent[];
  undated: TimelineItem[];
  error: string;
}

function toMs(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

function fmtRange(startMs: number, endMs: number | null): string {
  const s = new Date(startMs).toLocaleDateString();
  return endMs ? `${s} → ${new Date(endMs).toLocaleDateString()}` : `${s} → no end recorded`;
}

/**
 * Historical timeline & event intelligence (V3). Lanes are built only from
 * recorded relationship dates — evidence/notes carry record timestamps, not
 * event dates, and are deliberately excluded from the axis.
 */
export default function TimelinePage() {
  return (
    <Suspense>
      <TimelineInner />
    </Suspense>
  );
}

function TimelineInner() {
  const searchParams = useSearchParams();
  const [entityIds, setEntityIds] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, EntityTimelines>>({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [cats, setCats] = useState<EventCategory[]>([
    "employment",
    "board",
    "ownership",
    "family",
    "education",
    "partnership",
    "other",
  ]);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [selected, setSelected] = useState<{ entityId: string; edgeId: string } | null>(null);

  // Deep link (?node=...) opens one entity, e.g. from a profile page.
  useEffect(() => {
    const initial = searchParams.get("node");
    if (initial && initial.trim()) setEntityIds([initial.trim()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (entityIds.length === 0) {
      setData({});
      return;
    }
    let live = true;
    setLoading(true);
    setErr("");
    Promise.all(
      entityIds.map(async (id) => {
        try {
          const [node, rows] = await Promise.all([api.node(id), api.timeline(id)]);
          const dated: TimelineEvent[] = [];
          const undated: TimelineItem[] = [];
          for (const r of rows) {
            const startMs = toMs(r.edge.start_date);
            if (startMs === null) {
              undated.push(r);
              continue;
            }
            dated.push({
              edgeId: r.edge.id,
              entityId: id,
              entityName: node.name,
              rel: r.edge.rel_type,
              category: REL2CAT[r.edge.rel_type] ?? "other",
              startMs,
              endMs: toMs(r.edge.end_date),
              neighborId: r.neighbor.id,
              neighborName: r.neighbor.name,
              neighborLabel: r.neighbor.label,
              direction: r.edge.from_id === id ? "out" : ("in" as const),
              confidence: r.edge.confidence,
              source: r.edge.source,
            });
          }
          return { id, name: node.name, label: node.label, dated, undated, error: "" } as EntityTimelines;
        } catch (e) {
          return {
            id,
            name: id,
            dated: [],
            undated: [],
            error: e instanceof Error ? e.message : "Failed to load",
          } as EntityTimelines;
        }
      }),
    ).then((rows) => {
      if (!live) return;
      const m: Record<string, EntityTimelines> = {};
      for (const r of rows) m[r.id] = r;
      setData(m);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [entityIds]);

  const addEntity = (n: GraphNode | null) => {
    if (n && !entityIds.includes(n.id)) {
      setSelected(null);
      setEntityIds((ids) => [...ids, n.id]);
    }
  };

  const removeEntity = (id: string) => {
    setEntityIds((ids) => ids.filter((x) => x !== id));
    setSelected((s) => (s && s.entityId === id ? null : s));
  };

  const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
  const untilMs = until ? new Date(`${until}T23:59:59`).getTime() : null;
  const rangeActive = fromMs !== null || untilMs !== null;

  const lanes = useMemo(
    () =>
      entityIds.map((id) => {
        const d = data[id];
        const events = (d?.dated ?? []).filter(
          (e) =>
            cats.includes(e.category) &&
            (fromMs === null || (e.endMs ?? e.startMs) >= fromMs) &&
            (untilMs === null || e.startMs <= untilMs),
        );
        return {
          entityId: id,
          entityName: d?.name ?? id,
          entityLabel: d?.label,
          events,
        };
      }),
    [entityIds, data, cats, fromMs, untilMs],
  );

  const undatedAll = useMemo(
    () =>
      entityIds.flatMap((id) =>
        (data[id]?.undated ?? []).map((r) => ({ entityId: id, entityName: data[id]?.name ?? id, row: r })),
      ),
    [entityIds, data],
  );

  const selectedEvent: TimelineEvent | null = useMemo(() => {
    if (!selected) return null;
    for (const l of lanes) {
      const f = l.events.find((e) => e.edgeId === selected.edgeId);
      if (f) return f;
    }
    // Selected event may be filtered out — look in raw data.
    const d = data[selected.entityId];
    return (
      d?.dated.find((e) => e.edgeId === selected.edgeId) ??
      d?.undated
        .map((r) => ({
          edgeId: r.edge.id,
          entityId: selected.entityId,
          entityName: d.name,
          rel: r.edge.rel_type,
          category: (REL2CAT[r.edge.rel_type] ?? "other") as EventCategory,
          startMs: 0,
          endMs: null as number | null,
          neighborId: r.neighbor.id,
          neighborName: r.neighbor.name,
          neighborLabel: r.neighbor.label,
          direction: (r.edge.from_id === selected.entityId ? "out" : "in") as "out" | "in",
          confidence: r.edge.confidence,
          source: r.edge.source,
        }))
        .find((e) => e.edgeId === selected.edgeId) ??
      null
    );
  }, [selected, lanes, data]);

  const concurrent = useMemo(() => {
    if (!selectedEvent || selectedEvent.startMs === 0) return [];
    const s0 = selectedEvent.startMs;
    const s1 = selectedEvent.endMs ?? Date.now();
    const out: TimelineEvent[] = [];
    for (const l of lanes) {
      for (const e of l.events) {
        if (e.edgeId === selectedEvent.edgeId) continue;
        const e1 = e.endMs ?? Date.now();
        if (e.startMs <= s1 && e1 >= s0) out.push(e);
        if (out.length >= 8) return out;
      }
    }
    return out;
  }, [selectedEvent, lanes]);

  const nowMs = useMemo(() => Date.now(), []);
  const totalDated = lanes.reduce((n, l) => n + l.events.length, 0);
  const presentCats = useMemo(() => {
    const s = new Set<EventCategory>();
    for (const id of entityIds) for (const e of data[id]?.dated ?? []) s.add(e.category);
    return [...s];
  }, [entityIds, data]);

  const toggleCat = (c: EventCategory) =>
    setCats((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));

  return (
    <main className="nw-main nw-explore">
      <div className="explorer hier">
        <section className="explorer-center" aria-label="Timeline canvas">
          <div className="explorer-toolbar">
            <strong>Timeline</strong>
            <span className="tiny mono">
              {entityIds.length} entit{entityIds.length === 1 ? "y" : "ies"} · {totalDated} dated events · {undatedAll.length} undated
            </span>
            <span className="grow" />
            <span className="tiny">Wheel zooms · drag pans · click selects · Esc clears</span>
          </div>

          <div className="explorer-canvas">
            {entityIds.length === 0 ? (
              <div className="explorer-tree">
                <EmptyState text="Pick an entity on the left to open its timeline. Add more to compare." />
              </div>
            ) : (
              <TimelineCanvas
                lanes={lanes}
                nowMs={nowMs}
                selectedEdgeId={selected?.edgeId ?? null}
                onSelectEvent={(entityId, edgeId) => setSelected({ entityId, edgeId })}
                onClearSelection={() => setSelected(null)}
              />
            )}
          </div>

          <div className="explorer-status">
            <span>Dashed bar end = no end recorded (not confirmed ongoing) · undated relationships listed left, never plotted</span>
          </div>
        </section>

        <aside className="explorer-panel explorer-right" aria-label="Inspector">
          <div className="insp-section">
            <h4>Entities</h4>
            <NodePicker label="Add entity to compare" value={null} onPick={addEntity} />
            {entityIds.length > 0 && (
              <ul className="list">
                {entityIds.map((id) => (
                  <li key={id}>
                    <span className={`badge b-type-${data[id]?.label ?? "Concept"}`}>{data[id]?.label ?? "…"}</span>
                    <span className="grow"><strong>{data[id]?.name ?? id}</strong></span>
                    <button type="button" className="btn-sm btn-ghost" onClick={() => removeEntity(id)} title="Remove from comparison">
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {loading && <p className="empty">Loading timelines…</p>}
            {err && <ErrorState message={err} />}
            {entityIds.map((id) =>
              data[id]?.error ? <ErrorState key={id} message={`${data[id].name}: ${data[id].error}`} /> : null,
            )}
          </div>

          <div className="insp-section">
            <h4>Event types</h4>
            {presentCats.length === 0 ? (
              <p className="empty">No dated events to filter.</p>
            ) : (
              presentCats.map((c) => (
                <label key={c} className="checkline">
                  <input type="checkbox" checked={cats.includes(c)} onChange={() => toggleCat(c)} /> {c}
                </label>
              ))
            )}
            <h4 className="mt">Date range</h4>
            <div className="row wrap">
              <div>
                <label className="flabel">From</label>
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div>
                <label className="flabel">Until</label>
                <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              </div>
            </div>
            {rangeActive && <p className="tiny mt">Undated items carry no position and ignore the range.</p>}
          </div>

          <div className="insp-section">
            <h4>Undated relationships · {undatedAll.length}</h4>
            {undatedAll.length === 0 ? (
              <p className="empty">Every loaded relationship carries a start date.</p>
            ) : (
              <ul className="list">
                {undatedAll.slice(0, 30).map(({ entityId, entityName, row }) => (
                  <li key={`${entityId}-${row.edge.id}`}>
                    <span className="badge b-type-Organization mono">{row.edge.rel_type}</span>
                    <button
                      type="button" className="btn-sm btn-ghost grow" style={{ justifyContent: "flex-start" }}
                      onClick={() => setSelected({ entityId, edgeId: row.edge.id })}
                      title={`On ${entityName} — no recorded dates`}
                    >
                      {row.neighbor.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {undatedAll.length > 30 && <p className="tiny">Showing 30 of {undatedAll.length}.</p>}
          </div>

          <div className="insp-section">
            <h4>Event</h4>
            {!selectedEvent ? (
              <p className="empty">Select a bar, marker, or undated row to inspect the event.</p>
            ) : (
              <>
                {selectedEvent.startMs === 0 ? (
                  <div className="err">No recorded dates for this relationship — it cannot be placed on the axis.</div>
                ) : null}
                <p>
                  <span className="badge b-type-Organization mono">{selectedEvent.rel}</span>{" "}
                  <span className={`badge ${selectedEvent.confidence === "verified" ? "b-verified" : selectedEvent.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                    {selectedEvent.confidence}
                  </span>
                </p>
                <dl className="kv">
                  <div style={{ display: "contents" }}>
                    <dt>Event</dt>
                    <dd>{selectedEvent.entityName} —[{selectedEvent.rel}]→ {selectedEvent.neighborName}</dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>When</dt>
                    <dd>
                      {selectedEvent.startMs === 0
                        ? "Unknown — not plotted"
                        : selectedEvent.endMs
                          ? `${new Date(selectedEvent.startMs).toLocaleDateString()} → ${new Date(selectedEvent.endMs).toLocaleDateString()}`
                          : `${new Date(selectedEvent.startMs).toLocaleDateString()} → no end recorded`}
                    </dd>
                  </div>
                  <div style={{ display: "contents" }}>
                    <dt>Relationship</dt>
                    <dd className="mono tiny">{selectedEvent.edgeId}</dd>
                  </div>
                </dl>
                <div className="row wrap mt">
                  {(() => {
                    const href = profileHrefFor(
                      data[selectedEvent.entityId]?.label,
                      selectedEvent.entityId,
                    );
                    return href ? (
                      <Link className="btn-sm btn" href={href}>Open {selectedEvent.entityName} →</Link>
                    ) : (
                      <Link className="btn-sm btn" href={`/search?q=${encodeURIComponent(selectedEvent.entityName)}`}>Search {selectedEvent.entityName} →</Link>
                    );
                  })()}
                  {(() => {
                    const nhref = profileHrefFor(selectedEvent.neighborLabel, selectedEvent.neighborId);
                    return nhref ? (
                      <Link className="btn-sm btn" href={nhref}>Open {selectedEvent.neighborName} →</Link>
                    ) : null;
                  })()}
                  <Link className="btn-sm btn" href={`/?node=${selectedEvent.entityId}`}>Explorer →</Link>
                  {selectedEvent.neighborLabel === "Organization" && (
                    <Link className="btn-sm btn" href={`/org/${selectedEvent.neighborId}/hierarchy`}>Hierarchy →</Link>
                  )}
                </div>
                {concurrent.length > 0 && (
                  <>
                    <h4 className="mt">Concurrent events</h4>
                    <ul className="list">
                      {concurrent.map((e) => (
                        <li key={e.edgeId}>
                          <span className="grow">
                            {e.entityName} — {e.rel} · {e.neighborName}
                          </span>
                          <button type="button" className="btn-sm btn-ghost" onClick={() => setSelected({ entityId: e.entityId, edgeId: e.edgeId })}>
                            Open
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <h4 className="mt">Evidence</h4>
                <EvidenceRefs ids={[selectedEvent.source]} />
              </>
            )}
          </div>

          <div className="insp-section">
            <h4>Add entities</h4>
            <p className="tiny">Use the picker above to compare timelines side by side on one axis.</p>
            <p className="mt">
              <Link className="btn btn-sm" href="/">
                <Plus size={13} /> Explore Graph
              </Link>
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}
