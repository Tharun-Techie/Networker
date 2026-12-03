"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play, RefreshCw } from "lucide-react";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import getNodeImageProgram from "sigma/rendering/webgl/programs/node.image";
import type { GraphEdge, GraphNode } from "@/lib/api";
import { TYPE_STYLE, styleFor } from "./nodeIcons";

/** Target width (graph units) the layout is normalized into. */
const LAYOUT_WIDTH = 24;
/** Frames per layout chunk; Stop cancels between chunks. */
const LAYOUT_ITERS_PER_CHUNK = 25;
const LAYOUT_TOTAL_ITERS = 300;
/** Two clicks within this window count as a double-click expand. */
const DOUBLE_CLICK_MS = 350;

export interface GraphControls {
  fit: () => void;
  runLayout: () => void;
  pauseLayout: () => void;
  centerOn: (id: string) => void;
}

function edgeBaseColor(confidence: string): string {
  return confidence === "verified"
    ? "#16a34a"
    : confidence === "inferred"
      ? "#d97706"
      : "#9ca3af";
}

/**
 * Shared Sigma.js canvas for the investigation workspace.
 * - Incremental updates: nodes/edges are added and removed in place, so
 *   existing positions survive expansion, collapse, and filtering.
 * - Single click selects (node or edge, never both); background click clears.
 * - Double-click is detected locally and reported for neighborhood expansion.
 * - Highlight sets recolor a path; everything else dims but stays visible.
 * - Force-directed layout runs in cancellable chunks; nothing auto-runs
 *   after data changes, so exploration never jumps under the cursor.
 */
export default function GraphCanvas({
  nodes,
  edges,
  selectedNodeId = null,
  selectedEdgeId = null,
  highlightNodeIds = [],
  highlightEdgeIds = [],
  showEdgeLabels = false,
  onSelectNode,
  onSelectEdge,
  onExpandNode,
  controlsRef,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  highlightNodeIds?: string[];
  highlightEdgeIds?: string[];
  showEdgeLabels?: boolean;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (e: GraphEdge | null) => void;
  onExpandNode?: (id: string) => void;
  controlsRef?: React.MutableRefObject<GraphControls | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const posRef = useRef(new Map<string, { x: number; y: number }>());
  const runningRef = useRef(false);
  const remainingRef = useRef(0);
  const [layoutRunning, setLayoutRunning] = useState(false);
  const [layoutPaused, setLayoutPaused] = useState(false);
  const [ready, setReady] = useState(false);

  const cbRef = useRef({ onSelectNode, onSelectEdge, onExpandNode });
  cbRef.current = { onSelectNode, onSelectEdge, onExpandNode };
  const selRef = useRef({ selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds });
  selRef.current = { selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds };
  const dataRef = useRef({ nodes, edges });
  dataRef.current = { nodes, edges };

  /** Recompute sizes/colors from selection + highlight state. No rebuild. */
  const applyStyles = () => {
    const graph = graphRef.current;
    if (!graph) return;
    const { selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds } = selRef.current;
    const { nodes, edges } = dataRef.current;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edgeById = new Map(edges.map((e) => [e.id, e]));
    const highlightActive = highlightEdgeIds.length > 0 || highlightNodeIds.length > 0;
    const hlNodes = new Set(highlightNodeIds);
    const hlEdges = new Set(highlightEdgeIds);

    graph.forEachNode((id) => {
      const n = byId.get(id);
      const base = styleFor(n?.label);
      const selected = id === selectedNodeId;
      const lit = !highlightActive || hlNodes.has(id);
      graph.setNodeAttribute(id, "size", base.size * (selected ? 1.7 : 1));
      graph.setNodeAttribute(id, "color", lit ? base.color : "#c3cad4");
    });
    graph.forEachEdge((id) => {
      const e = edgeById.get(id);
      const conf = e?.confidence ?? "unconfirmed";
      if (selectedEdgeId != null && id === selectedEdgeId) {
        graph.setEdgeAttribute(id, "color", "#0f172a");
        graph.setEdgeAttribute(id, "size", 3.5);
      } else if (highlightActive) {
        if (hlEdges.has(id)) {
          graph.setEdgeAttribute(id, "color", "#4f46e5");
          graph.setEdgeAttribute(id, "size", 3.5);
        } else {
          graph.setEdgeAttribute(id, "color", "#dfe3ea");
          graph.setEdgeAttribute(id, "size", 1.5);
        }
      } else {
        graph.setEdgeAttribute(id, "color", edgeBaseColor(conf));
        graph.setEdgeAttribute(id, "size", 2);
      }
    });
    sigmaRef.current?.refresh();
  };
  const stylesRef = useRef(applyStyles);
  stylesRef.current = applyStyles;

  const normalize = () => {
    const graph = graphRef.current;
    if (!graph || graph.order === 0) return;
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    graph.forEachNode((_, a) => {
      xMin = Math.min(xMin, a.x);
      xMax = Math.max(xMax, a.x);
      yMin = Math.min(yMin, a.y);
      yMax = Math.max(yMax, a.y);
    });
    const w = Math.max(xMax - xMin, 1);
    const h = Math.max(yMax - yMin, 1);
    const scale = LAYOUT_WIDTH / Math.max(w, h);
    const cx = (xMin + xMax) / 2;
    const cy = (yMin + yMax) / 2;
    graph.forEachNode((n, a) => {
      graph.setNodeAttribute(n, "x", (a.x - cx) * scale);
      graph.setNodeAttribute(n, "y", (a.y - cy) * scale);
    });
  };

  /**
   * Chunked ForceAtlas2 with pause/resume: pausing keeps the remaining
   * iteration budget, so Resume continues instead of restarting.
   */
  const runLayout = (total = LAYOUT_TOTAL_ITERS) => {
    const graph = graphRef.current;
    const renderer = sigmaRef.current;
    if (!graph || !renderer || graph.order === 0 || runningRef.current) return;
    if (remainingRef.current <= 0) remainingRef.current = total;
    runningRef.current = true;
    setLayoutRunning(true);
    setLayoutPaused(false);
    const settings = {
      ...forceAtlas2.inferSettings(graph),
      gravity: 0.1,
      adjustSizes: true,
      barnesHutOptimize: graph.order > 100,
      barnesHutTheta: 0.6,
    };
    const chunk = () => {
      if (!runningRef.current) {
        // Paused: remaining budget kept for Resume.
        setLayoutRunning(false);
        setLayoutPaused(remainingRef.current > 0);
        return;
      }
      const n = Math.min(LAYOUT_ITERS_PER_CHUNK, remainingRef.current);
      if (n <= 0) {
        runningRef.current = false;
        remainingRef.current = 0;
        setLayoutRunning(false);
        setLayoutPaused(false);
        normalize();
        stylesRef.current();
        renderer.refresh();
        fit();
        return;
      }
      forceAtlas2.assign(graph, { iterations: n, settings });
      remainingRef.current -= n;
      renderer.refresh();
      requestAnimationFrame(chunk);
    };
    requestAnimationFrame(chunk);
  };

  const pauseLayout = () => {
    runningRef.current = false;
    setLayoutRunning(false);
    setLayoutPaused(remainingRef.current > 0);
  };

  // Sigma normalizes node positions into a [0,1]² square every frame and the
  // default camera (center 0.5,0.5, ratio 1) frames it exactly — so "fit" is
  // just a reset to default. Ratio 1.15 adds breathing room.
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
    // Raw graph units -> viewport pixels -> framed units (the camera's space).
    const vp = renderer.graphToViewport({
      x: graph.getNodeAttribute(id, "x"),
      y: graph.getNodeAttribute(id, "y"),
    });
    const framed = renderer.viewportToFramedGraph(vp);
    renderer
      .getCamera()
      .animate({ x: framed.x, y: framed.y, angle: 0, ratio: 0.6 }, { duration: 400 });
  };

  // Mount once: renderer, events, keyboard. Never rebuilt for data changes.
  useEffect(() => {
    if (!ref.current) return;
    const container = ref.current;
    const graph = new Graph();
    graphRef.current = graph;

    const renderer = new Sigma(graph, container, {
      nodeProgramClasses: { image: getNodeImageProgram() },
    });
    sigmaRef.current = renderer;

    if (controlsRef) {
      controlsRef.current = {
        fit,
        runLayout: () => runLayout(),
        pauseLayout,
        centerOn,
      };
    }

    let lastClick: { id: string; at: number } | null = null;
    const edgeLookup = () =>
      new Map(dataRef.current.edges.map((e) => [e.id, e] as const));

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
      const found = edgeLookup().get(edge) ?? null;
      cbRef.current.onSelectEdge?.(found);
      cbRef.current.onSelectNode?.(null);
    });
    renderer.on("clickStage", () => {
      cbRef.current.onSelectNode?.(null);
      cbRef.current.onSelectEdge?.(null);
    });

    // Drag nodes: grab on mousedown, move with the pointer, release on mouseup.
    let dragged: string | null = null;
    const onDownNode = (e: { node: string }) => {
      dragged = e.node;
      renderer.getCamera().disable();
      container.style.cursor = "grabbing";
    };
    const onMove = (e: { x: number; y: number; preventSigmaDefault: () => void }) => {
      if (!dragged) return;
      e.preventSigmaDefault();
      const pos = renderer.viewportToGraph(e);
      graph.setNodeAttribute(dragged, "x", pos.x);
      graph.setNodeAttribute(dragged, "y", pos.y);
      renderer.refresh();
    };
    const onUp = () => {
      if (!dragged) return;
      dragged = null;
      renderer.getCamera().enable();
      container.style.cursor = "";
    };
    const onEnterNode = () => {
      if (!dragged) container.style.cursor = "grab";
    };
    const onLeaveNode = () => {
      if (!dragged) container.style.cursor = "";
    };
    renderer.on("downNode", onDownNode);
    renderer.getMouseCaptor().on("mousemovebody", onMove);
    renderer.getMouseCaptor().on("mouseup", onUp);
    renderer.on("enterNode", onEnterNode);
    renderer.on("leaveNode", onLeaveNode);

    setReady(true);
    // First paint only: initial layout once data arrives (see data effect).
    return () => {
      runningRef.current = false;
      renderer.kill();
      sigmaRef.current = null;
      graphRef.current = null;
      if (controlsRef) controlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Incremental data sync: add/remove in place, keep positions.
  const firstPaint = useRef(true);
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph || !ready) return;
    // Remember current positions before structural changes.
    graph.forEachNode((id, a) => {
      posRef.current.set(id, { x: a.x as number, y: a.y as number });
    });

    const incoming = new Set(nodes.map((n) => n.id));
    const ordered = [...nodes].sort((a, b) => styleFor(b.label).rank - styleFor(a.label).rank);

    // Remove nodes that left the visible set (incident edges go with them).
    const doomed: string[] = [];
    graph.forEachNode((id) => {
      if (!incoming.has(id)) doomed.push(id);
    });
    for (const id of doomed) graph.dropNode(id);

    // Add newcomers at remembered or ring positions.
    let i = 0;
    for (const n of ordered) {
      if (!graph.hasNode(n.id)) {
        const saved = posRef.current.get(n.id);
        const angle = (2 * Math.PI * i) / Math.max(ordered.length, 1);
        graph.addNode(n.id, {
          label: n.name,
          x: saved?.x ?? Math.cos(angle) * 8,
          y: saved?.y ?? Math.sin(angle) * 8,
          size: styleFor(n.label).size,
          color: styleFor(n.label).color,
          type: "image",
          image: styleFor(n.label).icon,
        });
      } else {
        graph.setNodeAttribute(n.id, "label", n.name);
      }
      i++;
    }

    // Sync edges.
    const want = new Map(edges.map((e) => [e.id, e]));
    const stale: string[] = [];
    graph.forEachEdge((id) => {
      if (!want.has(id)) stale.push(id);
    });
    for (const id of stale) graph.dropEdge(id);
    for (const e of edges) {
      if (!graph.hasEdge(e.id) && graph.hasNode(e.from_id) && graph.hasNode(e.to_id)) {
        try {
          graph.addEdgeWithKey(e.id, e.from_id, e.to_id, {
            label: e.rel_type,
            type: "arrow",
            size: 2,
            color: edgeBaseColor(e.confidence),
          });
        } catch {
          /* duplicate */
        }
      }
    }

    stylesRef.current();
    if (firstPaint.current && graph.order > 0) {
      firstPaint.current = false;
      runLayout();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, ready]);

  // Selection/highlight only restyle — positions and data untouched.
  useEffect(() => {
    if (ready) stylesRef.current();
  }, [selectedNodeId, selectedEdgeId, highlightNodeIds, highlightEdgeIds, ready]);

  // Relationship labels on demand, auto-capped so large graphs stay legible.
  useEffect(() => {
    const renderer = sigmaRef.current;
    if (!renderer || !ready) return;
    try {
      renderer.setSetting("renderEdgeLabels", showEdgeLabels && edges.length <= 80);
      renderer.refresh();
    } catch {
      /* older renderer without the setting */
    }
  }, [showEdgeLabels, edges.length, ready]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      cbRef.current.onSelectNode?.(null);
      cbRef.current.onSelectEdge?.(null);
    } else if (e.key === "f" || e.key === "F") {
      fit();
    }
  };

  return (
    <div className="graph-wrap">
      <div ref={ref} className="graph-canvas" tabIndex={0} onKeyDown={onKeyDown} />
      <div className="graph-actions">
        {layoutRunning ? (
          <button type="button" className="btn-sm" onClick={pauseLayout} title="Pause layout — Resume continues">
            <Pause size={13} /> Pause
          </button>
        ) : layoutPaused ? (
          <button type="button" className="btn-sm" onClick={() => runLayout()} title="Resume layout">
            <Play size={13} /> Resume
          </button>
        ) : (
          <button type="button" className="btn-sm" onClick={() => runLayout()} title="Run force-directed layout">
            <RefreshCw size={13} /> Layout
          </button>
        )}
        <button type="button" className="btn-sm" onClick={fit} title="Fit graph (F)">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
      <div className="graph-legend">
        {Object.entries(TYPE_STYLE).map(([t, s]) => (
          <span key={t}>
            <img src={s.icon} alt={t} width={16} height={16} />
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}
