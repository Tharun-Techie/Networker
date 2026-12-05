import { REL_CATEGORIES } from "@networker/shared";

/**
 * Visual encoding — single source of truth for what every pixel means.
 * Canvas (Cytoscape) and tables both read these maps so they never disagree.
 *
 * Nodes: shape + color by entity type, size by loaded-graph degree.
 * Edges: color by relationship category, width by confidence weight,
 *   dash reserved for doubt (unconfirmed), arrows for directed relations.
 */

export const NODE_SHAPE: Record<string, string> = {
  Person: "ellipse",
  Organization: "round-rectangle",
  Family: "hexagon",
  Institution: "diamond",
  Location: "triangle",
};

export const NODE_COLOR: Record<string, string> = {
  Person: "#2563eb",
  Organization: "#7c3aed",
  Family: "#db2777",
  Institution: "#059669",
  Location: "#0369a1",
  Concept: "#4b5563",
};

const CATEGORY_COLOR: Record<string, string> = {
  family: "#db2777",
  board: "#7c3aed",
  employment: "#2563eb",
  ownership: "#b45309",
  education: "#059669",
  partnership: "#0d9488",
  location: "#0369a1",
};

/** Relationship type -> category color. */
export const REL_COLOR: Record<string, string> = Object.fromEntries(
  Object.entries(REL_CATEGORIES).flatMap(([cat, rels]) =>
    rels.map((r) => [r, CATEGORY_COLOR[cat] ?? "#64748b"]),
  ),
);

/** Confidence -> edge width px. */
export const CONF_WIDTH: Record<string, number> = {
  verified: 3,
  inferred: 2,
  unconfirmed: 1,
};

/** Confidence -> line style. Dash means doubt, nothing else. */
export function confDash(confidence: string): "solid" | "dashed" {
  return confidence === "unconfirmed" ? "dashed" : "solid";
}

/** Symmetric relations render without arrows; everything else is directed. */
const SYMMETRIC_REL = new Set([
  "spouse_of",
  "sibling_of",
  "worked_with",
  "former_colleague_of",
  "partner_of",
  "served_with",
  "associated_with",
  "family_of",
]);

export function relArrow(relType: string): "triangle" | "none" {
  return SYMMETRIC_REL.has(relType) ? "none" : "triangle";
}

/** Node diameter px from degree within the loaded graph. */
export function nodeSizePx(degree: number): number {
  const d = Number.isFinite(degree) ? Math.max(0, degree) : 0;
  return Math.min(80, Math.max(28, 28 + 7 * Math.sqrt(d)));
}

export function nodeShape(label?: string): string {
  return (label && NODE_SHAPE[label]) || "ellipse";
}

export function nodeColor(label?: string | null): string {
  return (label && NODE_COLOR[label]) || "#64748b";
}

export function edgeColor(relType: string): string {
  return REL_COLOR[relType] ?? "#64748b";
}

export function edgeWidth(confidence: string): number {
  return CONF_WIDTH[confidence] ?? 1;
}
