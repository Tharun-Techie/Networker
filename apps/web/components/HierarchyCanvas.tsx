"use client";

import { useEffect, useRef } from "react";
import cytoscape, { type CytoscapeOptions, type ElementDefinition } from "cytoscape";
import { Maximize2 } from "lucide-react";
import type { GraphEdge, GraphNode, TreeNode } from "@/lib/api";
import { ShapeGlyph } from "./CytoscapeCanvas";
import {
  confDash,
  edgeColor,
  edgeWidth,
  nodeColor,
  nodeShape,
  relArrow,
} from "./graphStyles";

const HSPACE = 26;
const VSPACE = 20;
/** Cytoscape units are screen px — scale the tidy tree slots up. */
const SCALE = 8;
const DOUBLE_CLICK_MS = 350;

export interface HierarchyControls {
  fit: () => void;
  centerOn: (id: string) => void;
}

interface PlacedEdge {
  id: string;
  from: string;
  to: string;
  rel: string;
  edge: GraphEdge;
}

/**
 * Tidy layered layout for one hierarchy tree: leaves take sequential slots,
 * parents center over their children. Deterministic, so unrelated branches
 * keep their positions when a subtree expands or collapses.
 */
function layoutTree(root: TreeNode): { pos: Map<string, { x: number; y: number }>; edges: PlacedEdge[] } {
  const pos = new Map<string, { x: number; y: number }>();
  const edges: PlacedEdge[] = [];
  let cursor = 0;
  const visit = (t: TreeNode, depth: number): number => {
    for (const c of t.children) {
      edges.push({
        id: c.edge?.id ?? `tree-${t.node.id}-${c.node.id}`,
        from: t.node.id,
        to: c.node.id,
        rel: c.edge?.rel_type ?? "",
        edge: c.edge ?? ({ id: `tree-${t.node.id}-${c.node.id}`, from_id: t.node.id, to_id: c.node.id, rel_type: "", confidence: "unconfirmed", source: "" } as GraphEdge),
      });
    }
    if (t.children.length === 0) {
      const x = cursor * HSPACE;
      cursor += 1;
      pos.set(t.node.id, { x, y: depth * VSPACE });
      return x;
    }
    const xs = t.children.map((c) => visit(c, depth + 1));
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    pos.set(t.node.id, { x, y: depth * VSPACE });
    return x;
  };
  visit(root, 0);
  // Center horizontally on zero.
  const xs = [...pos.values()].map((p) => p.x);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  for (const [id, p] of pos) pos.set(id, { x: p.x - cx, y: p.y });
  return { pos, edges };
}

function flatten(root: TreeNode): Map<string, GraphNode> {
  const out = new Map<string, GraphNode>();
  const visit = (t: TreeNode) => {
    out.set(t.node.id, t.node);
    for (const c of t.children) visit(c);
  };
  visit(root);
  return out;
}

/**
 * Interactive hierarchy visualization (ownership / corporate) on Cytoscape:
 * shape+color node language shared with the network canvas, directed
 * arrows, confidence-styled edges, pan/zoom, click select, double-click
 * expand, Esc/F keyboard shortcuts.
 */
export default function HierarchyCanvas({
  tree,
  selectedNodeId = null,
  selectedEdgeId = null,
  onSelectNode,
  onSelectEdge,
  onExpandNode,
  controlsRef,
}: {
  tree: TreeNode | null;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (e: GraphEdge | null) => void;
  onExpandNode?: (id: string) => void;
  controlsRef?: React.MutableRefObject<HierarchyControls | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  const cbRef = useRef({ onSelectNode, onSelectEdge, onExpandNode });
  cbRef.current = { onSelectNode, onSelectEdge, onExpandNode };
  const dataRef = useRef(tree);
  dataRef.current = tree;

  const fit = () => cyRef.current?.fit(undefined, 30);
  const centerOn = (id: string) => {
    const cy = cyRef.current;
    const n = cy?.getElementById(id);
    if (!cy || !n || n.empty()) return;
    cy.animate({ center: { eles: n }, zoom: 1 }, { duration: 400 });
  };

  // Mount once; data syncs below.
  useEffect(() => {
    if (!ref.current) return;
    const cy = cytoscape({
      container: ref.current,
      style: [
        {
          selector: "node",
          style: {
            shape: "data(shape)",
            "background-color": "data(color)",
            width: "data(size)",
            height: "data(size)",
            label: "data(name)",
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
          selector: "edge",
          style: {
            "line-color": "data(color)",
            width: "data(width)",
            "line-style": "data(dash)",
            "target-arrow-shape": "data(arrow)",
            "target-arrow-color": "data(color)",
            "curve-style": "bezier",
            label: "data(rel)",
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
      ] as unknown as NonNullable<CytoscapeOptions["style"]>,
      minZoom: 0.2,
      maxZoom: 2.5,
    });
    cyRef.current = cy;
    if (controlsRef) controlsRef.current = { fit, centerOn };

    let lastTap: { id: string; at: number } | null = null;
    cy.on("tap", "node", (evt) => {
      const id = evt.target.id();
      const now = Date.now();
      cbRef.current.onSelectNode?.(id);
      cbRef.current.onSelectEdge?.(null);
      if (lastTap && lastTap.id === id && now - lastTap.at < DOUBLE_CLICK_MS) {
        lastTap = null;
        cbRef.current.onExpandNode?.(id);
      } else {
        lastTap = { id, at: now };
      }
    });
    cy.on("tap", "edge", (evt) => {
      const layout = dataRef.current ? layoutTree(dataRef.current) : null;
      const found = layout?.edges.find((e) => e.id === evt.target.id())?.edge ?? null;
      cbRef.current.onSelectEdge?.(found);
      cbRef.current.onSelectNode?.(null);
    });
    cy.on("tap", (evt) => {
      if (evt.target === cy) {
        cbRef.current.onSelectNode?.(null);
        cbRef.current.onSelectEdge?.(null);
      }
    });

    return () => {
      cy.destroy();
      cyRef.current = null;
      if (controlsRef) controlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync tree data: add/remove/update in place, positions from the tidy layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !tree) return;
    const layout = layoutTree(tree);
    const nodesById = flatten(tree);

    cy.edges().forEach((e) => {
      if (!layout.edges.some((l) => l.id === e.id())) e.remove();
    });
    cy.nodes().forEach((n) => {
      if (!nodesById.has(n.id())) n.remove();
    });

    for (const [id, n] of nodesById) {
      const p = layout.pos.get(id) ?? { x: 0, y: 0 };
      const data = {
        id,
        name: n.name,
        shape: nodeShape(n.label),
        color: nodeColor(n.label),
        size: 30,
      };
      const existing = cy.getElementById(id);
      if (existing.empty()) {
        cy.add({
          data,
          position: { x: p.x * SCALE, y: p.y * SCALE },
        } as unknown as ElementDefinition);
      } else {
        existing.data("name", data.name);
        existing.data("shape", data.shape);
        existing.data("color", data.color);
        existing.position({ x: p.x * SCALE, y: p.y * SCALE });
      }
      existing.toggleClass("selected", id === selectedNodeId);
    }

    for (const e of layout.edges) {
      const data = {
        id: e.id,
        source: e.from,
        target: e.to,
        rel: e.rel,
        color: e.rel ? edgeColor(e.rel) : "#64748b",
        width: e.edge ? edgeWidth(e.edge.confidence) : 2,
        dash: e.edge ? confDash(e.edge.confidence) : "solid",
        arrow: "triangle" as const,
      };
      const existing = cy.getElementById(e.id);
      if (existing.empty()) {
        if (cy.getElementById(e.from).empty() || cy.getElementById(e.to).empty()) continue;
        try {
          cy.add({ data } as unknown as ElementDefinition);
        } catch {
          /* duplicate */
        }
      } else {
        existing.data("color", data.color);
        existing.data("width", data.width);
        existing.data("rel", data.rel);
      }
      cy.getElementById(e.id).toggleClass("selected", e.id === selectedEdgeId);
    }
    cy.fit(undefined, 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, selectedNodeId, selectedEdgeId]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      cbRef.current.onSelectNode?.(null);
      cbRef.current.onSelectEdge?.(null);
    } else if (e.key === "f" || e.key === "F") {
      fit();
    }
  };

  return (
    <div className="graph-wrap hier-canvas">
      <div ref={ref} className="graph-canvas" tabIndex={0} onKeyDown={onKeyDown} />
      <div className="graph-actions">
        <button type="button" className="btn-sm" onClick={fit} title="Fit hierarchy (F)">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
      <div className="graph-legend">
        {["Organization", "Person"].map((t) => (
          <span key={t}>
            <ShapeGlyph shape={nodeShape(t)} color={nodeColor(t)} />
            {t}
          </span>
        ))}
        <span className="tiny">arrow = direction</span>
      </div>
    </div>
  );
}
