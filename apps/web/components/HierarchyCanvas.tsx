"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import Graph from "graphology";
import Sigma from "sigma";
import getNodeImageProgram from "sigma/rendering/webgl/programs/node.image";
import type { GraphEdge, GraphNode, TreeNode } from "@/lib/api";
import { TYPE_STYLE, styleFor } from "./nodeIcons";

const HSPACE = 26;
const VSPACE = 20;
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
      pos.set(t.node.id, { x, y: -depth * VSPACE });
      return x;
    }
    const xs = t.children.map((c) => visit(c, depth + 1));
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    pos.set(t.node.id, { x, y: -depth * VSPACE });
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
 * Interactive hierarchy visualization (ownership / corporate).
 * Same Sigma/Graphology stack and node language as the network graph:
 * distinct org/person icons, directed arrows, confidence-colored edges,
 * pan/zoom, click select, double-click expand, Esc/F keyboard shortcuts.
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
  const graphRef = useRef<Graph | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const [ready, setReady] = useState(false);

  const cbRef = useRef({ onSelectNode, onSelectEdge, onExpandNode });
  cbRef.current = { onSelectNode, onSelectEdge, onExpandNode };

  const layout = tree ? layoutTree(tree) : null;
  const nodesById = tree ? flatten(tree) : new Map<string, GraphNode>();

  const fit = () => {
    const renderer = sigmaRef.current;
    const graph = graphRef.current;
    if (!renderer || !graph || graph.order === 0) return;
    renderer.getCamera().animate({ x: 0.5, y: 0.5, angle: 0, ratio: 1.15 }, { duration: 400 });
  };

  const centerOn = (id: string) => {
    const graph = graphRef.current;
    const renderer = sigmaRef.current;
    if (!graph || !renderer || !graph.hasNode(id)) return;
    const vp = renderer.graphToViewport({
      x: graph.getNodeAttribute(id, "x"),
      y: graph.getNodeAttribute(id, "y"),
    });
    const framed = renderer.viewportToFramedGraph(vp);
    renderer.getCamera().animate({ x: framed.x, y: framed.y, angle: 0, ratio: 0.6 }, { duration: 400 });
  };

  // Mount once; data syncs incrementally below.
  useEffect(() => {
    if (!ref.current) return;
    const container = ref.current;
    const graph = new Graph();
    graphRef.current = graph;
    const renderer = new Sigma(graph, container, {
      nodeProgramClasses: { image: getNodeImageProgram() },
      renderEdgeLabels: true,
    });
    sigmaRef.current = renderer;
    if (controlsRef) controlsRef.current = { fit, centerOn };

    let lastClick: { id: string; at: number } | null = null;
    const edgeLookup = () =>
      new Map((layout?.edges ?? []).map((e) => [e.id, e.edge] as const));

    renderer.on("clickNode", ({ node }) => {
      const now = Date.now();
      cbRef.current.onSelectNode?.(node);
      cbRef.current.onSelectEdge?.(null);
      if (lastClick && lastClick.id === node && now - lastClick.at < DOUBLE_CLICK_MS) {
        lastClick = null;
        cbRef.current.onExpandNode?.(node);
      } else {
        lastClick = { id: node, at: now };
      }
    });
    renderer.on("clickEdge", ({ edge }) => {
      cbRef.current.onSelectEdge?.(edgeLookup().get(edge) ?? null);
      cbRef.current.onSelectNode?.(null);
    });
    renderer.on("clickStage", () => {
      cbRef.current.onSelectNode?.(null);
      cbRef.current.onSelectEdge?.(null);
    });

    setReady(true);
    return () => {
      renderer.kill();
      sigmaRef.current = null;
      graphRef.current = null;
      if (controlsRef) controlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync tree data: add/remove/update in place.
  useEffect(() => {
    const graph = graphRef.current;
    const renderer = sigmaRef.current;
    if (!graph || !renderer || !ready || !layout) return;

    const incoming = new Set(nodesById.keys());
    const doomed: string[] = [];
    graph.forEachNode((id) => {
      if (!incoming.has(id)) doomed.push(id);
    });
    for (const id of doomed) graph.dropNode(id);

    for (const [id, n] of nodesById) {
      const p = layout.pos.get(id) ?? { x: 0, y: 0 };
      const style = styleFor(n.label);
      if (!graph.hasNode(id)) {
        graph.addNode(id, {
          label: n.name,
          x: p.x,
          y: p.y,
          size: style.size,
          color: style.color,
          type: "image",
          image: style.icon,
        });
      } else {
        graph.setNodeAttribute(id, "x", p.x);
        graph.setNodeAttribute(id, "y", p.y);
        graph.setNodeAttribute(id, "label", n.name);
      }
      const selected = id === selectedNodeId;
      graph.setNodeAttribute(id, "size", style.size * (selected ? 1.7 : 1));
    }

    const want = new Map(layout.edges.map((e) => [e.id, e]));
    const stale: string[] = [];
    graph.forEachEdge((id) => {
      if (!want.has(id)) stale.push(id);
    });
    for (const id of stale) graph.dropEdge(id);
    for (const e of layout.edges) {
      if (!graph.hasEdge(e.id) && graph.hasNode(e.from) && graph.hasNode(e.to)) {
        try {
          graph.addEdgeWithKey(e.id, e.from, e.to, {
            label: e.rel,
            type: "arrow",
            size: 2,
            color: "#64748b",
          });
        } catch {
          /* duplicate */
        }
      }
      if (graph.hasEdge(e.id)) {
        const selected = e.id === selectedEdgeId;
        graph.setEdgeAttribute(e.id, "color", selected ? "#0f172a" : "#64748b");
        graph.setEdgeAttribute(e.id, "size", selected ? 3.5 : 2);
      }
    }
    renderer.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, selectedNodeId, selectedEdgeId, ready]);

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
            <img src={TYPE_STYLE[t]?.icon} alt={t} width={16} height={16} />
            {t}
          </span>
        ))}
        <span className="tiny">arrow = direction</span>
      </div>
    </div>
  );
}
