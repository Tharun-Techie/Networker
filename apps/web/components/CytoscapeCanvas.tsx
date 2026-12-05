"use client";

import { useEffect, useRef, useState } from "react";
import cytoscape, { type ElementDefinition } from "cytoscape";
import { Maximize2 } from "lucide-react";
import type { GraphEdge, GraphNode } from "@/lib/api";
import { degreeOf, hopDistance } from "@/lib/graph-analysis";
import {
  confDash,
  edgeColor,
  edgeWidth,
  nodeColor,
  nodeShape,
  nodeSizePx,
  relArrow,
} from "./graphStyles";

export type CanvasLayout = "force" | "rings" | "hierarchy";

export interface GraphControls {
  fit: () => void;
  runLayout: () => void;
  centerOn: (id: string) => void;
}

/** Two taps within this window count as a double-tap expand. */
const DOUBLE_TAP_MS = 350;
/** Labels appear at or above this zoom; hubs/selected nodes always label. */
const LABEL_ZOOM = 1;

function ShapeGlyph({ shape, color }: { shape: string; color: string }) {
  const common = { width: 16, height: 16, viewBox: "0 0 16 16" };
  const body =
    shape === "ellipse" ? (
      <circle cx="8" cy="8" r="6" fill={color} />
    ) : shape === "round-rectangle" ? (
      <rect x="3" y="3" width="10" height="10" rx="2.5" fill={color} />
    ) : shape === "hexagon" ? (
      <polygon points="8,1 14,4.5 14,11.5 8,15 2,11.5 2,4.5" fill={color} />
    ) : shape === "diamond" ? (
      <polygon points="8,1 15,8 8,15 1,8" fill={color} />
    ) : shape === "triangle" ? (
      <polygon points="8,2 15,14 1,14" fill={color} />
    ) : (
      <circle cx="8" cy="8" r="6" fill={color} />
    );
  return <svg {...common}>{body}</svg>;
}

/**
 * Cytoscape investigation canvas. Replaces the Sigma force-hairball:
 * every visual property encodes meaning (shape/color = type, size =
 * degree, edge color = relationship category, width = confidence weight,
 * dash = doubt), labels follow zoom, and layouts are explicit choices
 * (force / rings-by-hop / hierarchy) that run on demand — exploration
 * never jumps under the cursor.
 */
export default function CytoscapeCanvas({
  nodes,
  edges,
  egoId = null,
  selectedNodeId = null,
  selectedEdgeId = null,
  highlightNodeIds = [],
  highlightEdgeIds = [],
  pinnedIds = [],
  communities = {},
  layout: layoutProp,
  onLayoutChange,
  onSelectNode,
  onSelectEdge,
  onExpandNode,
  controlsRef,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  egoId?: string | null;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  highlightNodeIds?: string[];
  highlightEdgeIds?: string[];
  pinnedIds?: string[];
  communities?: Record<string, number>;
  layout?: CanvasLayout;
  onLayoutChange?: (l: CanvasLayout) => void;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (e: GraphEdge | null) => void;
  onExpandNode?: (id: string) => void;
  controlsRef?: React.MutableRefObject<GraphControls | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const [innerLayout, setInnerLayout] = useState<CanvasLayout>("force");
  const layout = layoutProp ?? innerLayout;
  const setLayout = onLayoutChange ?? setInnerLayout;

  const cbRef = useRef({ onSelectNode, onSelectEdge, onExpandNode });
  cbRef.current = { onSelectNode, onSelectEdge, onExpandNode };
  const dataRef = useRef({ nodes, edges, egoId, communities });
  dataRef.current = { nodes, edges, egoId, communities };
  const selRef = useRef({ selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds, pinnedIds });
  selRef.current = { selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds, pinnedIds };
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  /** Recompute which labels are visible under the zoom rule. */
  const applyLabels = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const { selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds } = selRef.current;
    const hlNodes = new Set(highlightNodeIds);
    const hlEdges = new Set(highlightEdgeIds);
    const zoomed = cy.zoom() >= LABEL_ZOOM;
    cy.nodes().forEach((n) => {
      const show =
        zoomed ||
        n.id() === selectedNodeId ||
        hlNodes.has(n.id()) ||
        (n.data("degree") as number) >= 5;
      if (n.data("dispLabel") !== (show ? n.data("name") : "")) {
        n.data("dispLabel", show ? (n.data("name") as string) : "");
      }
    });
    cy.edges().forEach((e) => {
      const show = e.id() === selectedEdgeId || hlEdges.has(e.id());
      if (e.data("dispLabel") !== (show ? e.data("rel") : "")) {
        e.data("dispLabel", show ? (e.data("rel") as string) : "");
      }
    });
  };
  const labelsRef = useRef(applyLabels);
  labelsRef.current = applyLabels;

  /** Full layout run — explicit user action only. */
  const runFullLayout = () => {
    const cy = cyRef.current;
    if (!cy || cy.nodes().length === 0) return;
    const mode = layoutRef.current;
    if (mode === "rings") {
      const dist = hopDistance(
        { nodes: dataRef.current.nodes, edges: dataRef.current.edges },
        dataRef.current.egoId ?? "",
      );
      const maxRing = Math.max(1, ...[...dist.values()]);
      cy.nodes().forEach((n) => {
        n.data("ring", dist.get(n.id()) ?? maxRing + 1);
      });
      cy.layout({
        name: "concentric",
        concentric: (n) => maxRing + 1 - (n.data("ring") as number),
        equidistant: true,
        spacingFactor: 1.4,
        animate: true,
        animationDuration: 500,
        fit: true,
        padding: 30,
      }).run();
    } else if (mode === "hierarchy") {
      const ego = dataRef.current.egoId;
      cy.layout({
        name: "breadthfirst",
        directed: true,
        roots: ego ? [`#${CSS.escape(ego)}`] : undefined,
        spacingFactor: 1.2,
        animate: true,
        animationDuration: 500,
        fit: true,
        padding: 30,
      }).run();
    } else {
      cy.layout({
        name: "cose",
        randomize: false,
        animate: true,
        animationDuration: 500,
        fit: true,
        padding: 30,
        nodeRepulsion: 8000,
        idealEdgeLength: 90,
      }).run();
    }
  };
  const layoutRunRef = useRef(runFullLayout);
  layoutRunRef.current = runFullLayout;

  const fit = () => cyRef.current?.fit(undefined, 30);
  const centerOn = (id: string) => {
    const cy = cyRef.current;
    const n = cy?.getElementById(id);
    if (!cy || !n || n.empty()) return;
    cy.animate({ center: { eles: n }, zoom: 1.25 }, { duration: 400 });
  };

  // Mount once: renderer, events, keyboard. Data syncs incrementally below.
  useEffect(() => {
    if (!ref.current) return;
    // `data(field)` mappers are valid Cytoscape style but the bundled
    // @types/cytoscape models them narrowly — one fenced cast at the edge.
    const stylesheet = [
        {
          selector: "node",
          style: {
            shape: "data(shape)",
            "background-color": "data(color)",
            width: "data(size)",
            height: "data(size)",
            label: "data(dispLabel)",
            "font-size": 11,
            "text-valign": "bottom",
            "text-margin-y": 6,
            color: "#0f172a",
            "text-background-color": "#ffffff",
            "text-background-opacity": 0.85,
            "text-background-padding": 2,
          },
        },
        {
          selector: "node:parent",
          style: {
            "background-color": "#eef2ff",
            "background-opacity": 0.5,
            "border-width": 1,
            "border-color": "#c7d2fe",
            label: "data(groupLabel)",
            "font-size": 12,
            color: "#4338ca",
            "text-valign": "top",
            "text-margin-y": -6,
          },
        },
        {
          selector: "edge",
          style: {
            "line-color": "data(color)",
            width: "data(width)",
            "line-style": "data(dash)",
            "target-arrow-shape": "data(arrow)",
            "target-arrow-color": "data(color)",
            "curve-style": "bezier",
            label: "data(dispLabel)",
            "font-size": 10,
            color: "#334155",
            "text-background-color": "#ffffff",
            "text-background-opacity": 0.9,
            "text-background-padding": 2,
          },
        },
        {
          selector: ".selected",
          style: { "border-width": 3, "border-color": "#0f172a" },
        },
        {
          selector: "edge.selected",
          style: { "line-color": "#0f172a", "target-arrow-color": "#0f172a", width: 4 },
        },
        {
          selector: ".pinned",
          style: { "border-width": 4, "border-color": "#7c3aed" },
        },
        {
          selector: ".dimmed",
          style: { opacity: 0.22 },
        },
      ] as unknown as ElementDefinition[];
    const cy = cytoscape({
      container: ref.current,
      // Style + data mappers are runtime-valid; the cast is fenced to this call.
      style: stylesheet as unknown as Parameters<Parameters<typeof document.createElement>[1]>[0],
      minZoom: 0.2,
      maxZoom: 3,
    });
    cyRef.current = cy;

    if (controlsRef) {
      controlsRef.current = {
        fit,
        runLayout: () => layoutRunRef.current(),
        centerOn,
      };
    }

    let lastTap: { id: string; at: number } | null = null;
    cy.on("tap", "node", (evt) => {
      const id = evt.target.id();
      const now = Date.now();
      cbRef.current.onSelectNode?.(id);
      cbRef.current.onSelectEdge?.(null);
      if (lastTap && lastTap.id === id && now - lastTap.at < DOUBLE_TAP_MS) {
        lastTap = null;
        cbRef.current.onExpandNode?.(id);
      } else {
        lastTap = { id, at: now };
      }
    });
    cy.on("tap", "edge", (evt) => {
      const id = evt.target.id();
      const found = dataRef.current.edges.find((e) => e.id === id) ?? null;
      cbRef.current.onSelectEdge?.(found);
      cbRef.current.onSelectNode?.(null);
    });
    cy.on("tap", (evt) => {
      if (evt.target === cy) {
        cbRef.current.onSelectNode?.(null);
        cbRef.current.onSelectEdge?.(null);
      }
    });
    cy.on("zoom", () => labelsRef.current());

    return () => {
      cy.destroy();
      cyRef.current = null;
      if (controlsRef) controlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Incremental data sync: add/remove in place, keep positions of survivors.
  const firstPaint = useRef(true);
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const graph = { nodes, edges };
    const degrees = degreeOf(graph);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const wantEdges = new Map(edges.map((e) => [e.id, e]));

    // Sync community parents.
    const groupOf = new Map<string, string>();
    for (const [nid, g] of Object.entries(communities)) groupOf.set(nid, `group:${g}`);
    const wantParents = new Set(groupOf.values());
    cy.nodes(":parent").forEach((p) => {
      if (!wantParents.has(p.id())) cy.remove(p);
    });
    const groupSizes = new Map<string, number>();
    for (const g of groupOf.values()) groupSizes.set(g, (groupSizes.get(g) ?? 0) + 1);
    for (const [g, size] of groupSizes) {
      if (cy.getElementById(g).empty()) {
        cy.add({ data: { id: g, groupLabel: `Group ${g.split(":")[1]} · ${size}` } });
      } else {
        cy.getElementById(g).data("groupLabel", `Group ${g.split(":")[1]} · ${size}`);
      }
    }

    // Drop removed nodes/edges.
    cy.edges().forEach((e) => {
      if (!wantEdges.has(e.id())) e.remove();
    });
    cy.nodes().forEach((n) => {
      if (n.isParent()) return;
      if (!byId.has(n.id())) n.remove();
    });

    // Add newcomers near an existing neighbor (never disturb survivors).
    const added: string[] = [];
    const center = { x: 0, y: 0 };
    try {
      const ext = cy.extent();
      center.x = (ext.x1 + ext.x2) / 2;
      center.y = (ext.y1 + ext.y2) / 2;
    } catch {
      /* empty canvas */
    }
    let i = 0;
    for (const n of nodes) {
      const deg = degrees.get(n.id) ?? 0;
      const parent = groupOf.get(n.id);
      const data = {
        id: n.id,
        name: n.name,
        dispLabel: n.name,
        shape: nodeShape(n.label),
        color: nodeColor(n.label),
        size: nodeSizePx(deg),
        degree: deg,
        parent: parent ?? null,
      };
      const existing = cy.getElementById(n.id);
      if (existing.empty()) {
        let px = center.x;
        let py = center.y;
        const anchor = edges.find(
          (e) =>
            (e.to_id === n.id && !cy.getElementById(e.from_id).empty()) ||
            (e.from_id === n.id && !cy.getElementById(e.to_id).empty()),
        );
        if (anchor) {
          const other = anchor.to_id === n.id ? anchor.from_id : anchor.to_id;
          const pos = (cy.getElementById(other).position() ?? null) as { x: number; y: number } | null;
          if (pos) {
            const angle = (2 * Math.PI * i) / Math.max(nodes.length, 1);
            px = pos.x + Math.cos(angle) * 120;
            py = pos.y + Math.sin(angle) * 120;
          }
        } else {
          const angle = (2 * Math.PI * i) / Math.max(nodes.length, 1);
          px += Math.cos(angle) * 160;
          py += Math.sin(angle) * 160;
        }
        cy.add({ data, position: { x: px, y: py } });
        added.push(n.id);
      } else {
        existing.data("name", data.name);
        existing.data("dispLabel", data.dispLabel);
        existing.data("shape", data.shape);
        existing.data("color", data.color);
        existing.data("size", data.size);
        existing.data("degree", data.degree);
        if (parent) existing.move({ parent });
        else existing.move({ parent: null });
      }
      i++;
    }

    // Sync edges.
    for (const e of edges) {
      if (!cy.getElementById(e.id).empty()) {
        cy.getElementById(e.id).data({
          color: edgeColor(e.rel_type),
          width: edgeWidth(e.confidence),
          dash: confDash(e.confidence),
          arrow: relArrow(e.rel_type),
        });
        continue;
      }
      if (cy.getElementById(e.from_id).empty() || cy.getElementById(e.to_id).empty()) continue;
      try {
        cy.add({
          data: {
            id: e.id,
            source: e.from_id,
            target: e.to_id,
            rel: e.rel_type,
            dispLabel: "",
            color: edgeColor(e.rel_type),
            width: edgeWidth(e.confidence),
            dash: confDash(e.confidence),
            arrow: relArrow(e.rel_type),
          },
        });
      } catch {
        /* duplicate */
      }
    }

    labelsRef.current();
    if (firstPaint.current && nodes.length > 0) {
      firstPaint.current = false;
      layoutRunRef.current();
    } else if (added.length > 0) {
      // Settle newcomers only — survivors never move.
      const subset = cy.collection();
      for (const id of added) {
        const el = cy.getElementById(id);
        subset.merge(el);
        subset.merge(el.neighborhood());
      }
      try {
        subset.layout({ name: "cose", randomize: false, animate: true, animationDuration: 400, fit: false }).run();
      } catch {
        /* leave manual placement */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, communities]);

  // Selection / highlight / pins restyle only.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const hlActive = highlightEdgeIds.length > 0 || highlightNodeIds.length > 0;
    const hlNodes = new Set(highlightNodeIds);
    const hlEdges = new Set(highlightEdgeIds);
    const pins = new Set(pinnedIds);
    cy.nodes().forEach((n) => {
      if (n.isParent()) return;
      n.toggleClass("selected", n.id() === selectedNodeId);
      n.toggleClass("pinned", pins.has(n.id()));
      n.toggleClass("dimmed", hlActive && !hlNodes.has(n.id()));
    });
    cy.edges().forEach((e) => {
      e.toggleClass("selected", e.id() === selectedEdgeId);
      e.toggleClass("dimmed", hlActive && !hlEdges.has(e.id()));
    });
    labelsRef.current();
  }, [selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds, pinnedIds]);

  // Full layout when the mode changes.
  useEffect(() => {
    if (cyRef.current && cyRef.current.nodes().length > 0) layoutRunRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      cbRef.current.onSelectNode?.(null);
      cbRef.current.onSelectEdge?.(null);
    } else if (e.key === "f" || e.key === "F") {
      fit();
    }
  };

  const legend = [
    { t: "Person", shape: "ellipse", color: nodeColor("Person") },
    { t: "Organization", shape: "round-rectangle", color: nodeColor("Organization") },
    { t: "Family", shape: "hexagon", color: nodeColor("Family") },
    { t: "Institution", shape: "diamond", color: nodeColor("Institution") },
    { t: "Location", shape: "triangle", color: nodeColor("Location") },
  ];

  return (
    <div className="graph-wrap">
      <div ref={ref} className="graph-canvas" tabIndex={0} onKeyDown={onKeyDown} />
      <div className="graph-actions">
        {(["force", "rings", "hierarchy"] as CanvasLayout[]).map((m) => (
          <button
            key={m}
            type="button"
            className="btn-sm"
            aria-pressed={layout === m}
            style={layout === m ? { background: "#0f172a", color: "#fff" } : undefined}
            onClick={() => setLayout(m)}
            title={
              m === "force"
                ? "Force-directed layout"
                : m === "rings"
                  ? "Concentric rings by hop distance from ego"
                  : "Top-down hierarchy (ownership / family)"
            }
          >
            {m === "force" ? "Force" : m === "rings" ? "Rings" : "Tree"}
          </button>
        ))}
        <button type="button" className="btn-sm" onClick={fit} title="Fit graph (F)">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
      <div className="graph-legend">
        {legend.map((l) => (
          <span key={l.t}>
            <ShapeGlyph shape={l.shape} color={l.color} />
            {l.t}
          </span>
        ))}
      </div>
    </div>
  );
}

