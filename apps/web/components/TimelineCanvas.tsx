"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";

export type EventCategory =
  | "employment"
  | "board"
  | "ownership"
  | "family"
  | "education"
  | "partnership"
  | "other";

export interface TimelineEvent {
  edgeId: string;
  entityId: string;
  entityName: string;
  rel: string;
  category: EventCategory;
  /** Start timestamp (ms). Dated events only — undated ones never reach the canvas. */
  startMs: number;
  /** End timestamp (ms), or null when no end is recorded. */
  endMs: number | null;
  neighborId: string;
  neighborName: string;
  neighborLabel?: string;
  direction: "out" | "in";
  confidence: string;
  source: string;
}

export interface TimelineLane {
  entityId: string;
  entityName: string;
  entityLabel?: string;
  events: TimelineEvent[];
}

export const CATEGORY_COLORS: Record<EventCategory, string> = {
  employment: "#2563eb",
  board: "#7c3aed",
  ownership: "#b45309",
  family: "#db2777",
  education: "#059669",
  partnership: "#475569",
  other: "#64748b",
};

const GUTTER = 168;
const LANE_H = 46;
const AXIS_H = 28;
const MIN_SPAN_MS = 24 * 3600 * 1000;
const MAX_SPAN_MS = 200 * 365 * 24 * 3600 * 1000;

function tickStep(spanMs: number): { step: number; fmt: (t: number) => string } {
  const day = 24 * 3600 * 1000;
  if (spanMs > 5 * 365 * day)
    return {
      step: 365 * day,
      fmt: (t) => String(new Date(t).getFullYear()),
    };
  if (spanMs > 370 * day)
    return {
      step: 30 * day,
      fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: "short", year: "2-digit" }),
    };
  if (spanMs > 32 * day)
    return {
      step: 7 * day,
      fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    };
  return {
    step: day,
    fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  };
}

/**
 * SVG investigation timeline: one lane per entity on a shared time axis.
 * Wheel zooms around the cursor, drag pans, bars show recorded ranges only —
 * undated relationships never appear here (they live in the undated list).
 */
export default function TimelineCanvas({
  lanes,
  nowMs,
  selectedEdgeId = null,
  onSelectEvent,
  onClearSelection,
}: {
  lanes: TimelineLane[];
  nowMs: number;
  selectedEdgeId?: string | null;
  onSelectEvent: (entityId: string, edgeId: string) => void;
  onClearSelection: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [view, setView] = useState<{ t0: number; t1: number } | null>(null);

  const allEvents = useMemo(() => lanes.flatMap((l) => l.events), [lanes]);

  const fullDomain = useMemo(() => {
    if (allEvents.length === 0) {
      const y = 365 * 24 * 3600 * 1000;
      return { t0: nowMs - y, t1: nowMs + 30 * 24 * 3600 * 1000 };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const e of allEvents) {
      lo = Math.min(lo, e.startMs);
      hi = Math.max(hi, e.endMs ?? nowMs);
    }
    const pad = Math.max((hi - lo) * 0.06, 30 * 24 * 3600 * 1000);
    return { t0: lo - pad, t1: hi + pad };
  }, [allEvents, nowMs]);

  // Reset the view when the event set changes identity (entity added/removed).
  const eventKey = useMemo(
    () => lanes.map((l) => `${l.entityId}:${l.events.map((e) => e.edgeId).join(",")}`).join("|"),
    [lanes],
  );
  useEffect(() => {
    setView(fullDomain);
  }, [fullDomain, eventKey]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(320, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const v = view ?? fullDomain;
  const span = Math.max(v.t1 - v.t0, 1);
  const x = useCallback((t: number) => GUTTER + ((t - v.t0) / span) * (width - GUTTER - 8), [v.t0, span, width]);
  const tAt = useCallback((px: number) => v.t0 + ((px - GUTTER) / Math.max(width - GUTTER - 8, 1)) * span, [v.t0, span, width]);

  const zoom = useCallback(
    (factor: number, centerPx?: number) => {
      setView((cur) => {
        const base = cur ?? fullDomain;
        const c = centerPx === undefined ? (base.t0 + base.t1) / 2 : tAt(centerPx);
        let next = (base.t1 - base.t0) * factor;
        next = Math.min(Math.max(next, MIN_SPAN_MS), MAX_SPAN_MS);
        const r = (c - base.t0) / Math.max(base.t1 - base.t0, 1);
        return { t0: c - next * r, t1: c + next * (1 - r) };
      });
    },
    [fullDomain, tAt],
  );

  // Wheel zoom (non-passive so the page doesn't scroll under the cursor).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoom(e.deltaY > 0 ? 1.25 : 0.8, e.clientX - rect.left);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom]);

  // Drag pan.
  const dragRef = useRef<{ startPx: number; t0: number; t1: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest("[data-event]")) return;
    dragRef.current = { startPx: e.clientX, t0: v.t0, t1: v.t1 };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const plotW = Math.max(width - GUTTER - 8, 1);
    const dt = ((e.clientX - d.startPx) / plotW) * (d.t1 - d.t0);
    setView({ t0: d.t0 - dt, t1: d.t1 - dt });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const { step, fmt } = tickStep(span);
  const ticks: number[] = [];
  for (let t = Math.ceil(v.t0 / step) * step; t <= v.t1; t += step) ticks.push(t);

  const height = AXIS_H + lanes.length * LANE_H + 8;

  return (
    <div className="tl-wrap" ref={wrapRef} tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClearSelection();
        else if (e.key === "+" || e.key === "=") zoom(0.8);
        else if (e.key === "-") zoom(1.25);
      }}
    >
      <svg width="100%" height={height} role="img" aria-label="Event timeline"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onClick={(e) => {
          if (!(e.target as Element).closest("[data-event]")) onClearSelection();
        }}
      >
        {/* gridlines + axis */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={0} x2={x(t)} y2={height - 4} stroke="var(--line)" strokeWidth={1} />
            <text x={x(t) + 4} y={14} fontSize={11} fill="var(--ink-2)">{fmt(t)}</text>
          </g>
        ))}
        <line x1={GUTTER} y1={AXIS_H} x2={width} y2={AXIS_H} stroke="var(--line-strong)" strokeWidth={1} />
        {/* now marker */}
        {nowMs >= v.t0 && nowMs <= v.t1 && (
          <g>
            <line x1={x(nowMs)} y1={AXIS_H} x2={x(nowMs)} y2={height - 4} stroke="var(--danger)" strokeWidth={1} strokeDasharray="4 3" />
            <text x={x(nowMs) + 4} y={AXIS_H + 12} fontSize={11} fill="var(--danger)">today</text>
          </g>
        )}
        {lanes.map((lane, li) => {
          const cy = AXIS_H + li * LANE_H + LANE_H / 2;
          return (
            <g key={lane.entityId}>
              <line x1={0} y1={AXIS_H + (li + 1) * LANE_H} x2={width} y2={AXIS_H + (li + 1) * LANE_H} stroke="var(--line)" strokeWidth={1} />
              <text x={8} y={cy - 2} fontSize={12.5} fontWeight={700} fill="var(--ink)">
                {lane.entityName.length > 24 ? `${lane.entityName.slice(0, 23)}…` : lane.entityName}
              </text>
              <text x={8} y={cy + 13} fontSize={11} fill="var(--ink-3)">
                {lane.events.length} dated event{lane.events.length === 1 ? "" : "s"}
              </text>
              {lane.events.length === 0 && (
                <text x={GUTTER + 8} y={cy + 4} fontSize={12} fill="var(--ink-3)">No dated events — see undated list</text>
              )}
              {lane.events.map((e) => {
                const x0 = Math.max(x(e.startMs), GUTTER);
                const x1 = Math.min(x(e.endMs ?? nowMs), width - 4);
                const selected = e.edgeId === selectedEdgeId;
                const color = CATEGORY_COLORS[e.category];
                const y = cy - 8;
                if (x1 < GUTTER || x0 > width - 4) return null;
                const isPoint = (e.endMs ?? e.startMs) - e.startMs < 12 * 3600 * 1000;
                return (
                  <g key={e.edgeId} data-event={e.edgeId} style={{ cursor: "pointer" }}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onSelectEvent(lane.entityId, e.edgeId);
                    }}
                  >
                    <title>{`${e.rel}: ${e.neighborName} (${new Date(e.startMs).toLocaleDateString()} → ${e.endMs ? new Date(e.endMs).toLocaleDateString() : "no end recorded"})`}</title>
                    {isPoint ? (
                      <polygon
                        points={`${x0},${y - 7} ${x0 + 7},${y} ${x0},${y + 7} ${x0 - 7},${y}`}
                        fill={color} stroke={selected ? "#0f172a" : "none"} strokeWidth={selected ? 2.5 : 0}
                      />
                    ) : (
                      <rect
                        x={x0} y={y - 8} width={Math.max(x1 - x0, 3)} height={16} rx={3}
                        fill={color} fillOpacity={selected ? 1 : 0.82}
                        stroke={selected ? "#0f172a" : e.endMs ? "none" : "#0f172a"}
                        strokeWidth={selected ? 2.5 : 1.2}
                        strokeDasharray={e.endMs || selected ? undefined : "4 2"}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="graph-actions">
        <button type="button" className="btn-sm" onClick={() => zoom(0.7)} title="Zoom in (+)">
          <ZoomIn size={13} />
        </button>
        <button type="button" className="btn-sm" onClick={() => zoom(1.4)} title="Zoom out (-)">
          <ZoomOut size={13} />
        </button>
        <button type="button" className="btn-sm" onClick={() => setView(fullDomain)} title="Fit all events">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
      <div className="graph-legend">
        {(Object.keys(CATEGORY_COLORS) as Array<keyof typeof CATEGORY_COLORS>).map((c) => (
          <span key={c}>
            <span className="dot" style={{ background: CATEGORY_COLORS[c] }} />
            {c}
          </span>
        ))}
        <span className="tiny">dashed end = no end recorded</span>
      </div>
    </div>
  );
}
