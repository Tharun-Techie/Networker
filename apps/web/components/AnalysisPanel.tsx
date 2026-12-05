"use client";

import { useMemo } from "react";
import type { GraphResult } from "@/lib/api";
import {
  computeBrokers,
  singlePointsOfFailure,
  staleTies,
  weakTies,
} from "@/lib/graph-analysis";

/**
 * Network analysis over the visible graph: brokers, communities, weak and
 * stale ties, single points of failure. Every row is actionable — click to
 * select the node or edge in the canvas.
 */
export default function AnalysisPanel({
  graph,
  names,
  communities,
  groupsOn,
  onToggleGroups,
  selectedGroup,
  onSelectGroup,
  onSelectNode,
  onSelectEdge,
}: {
  graph: GraphResult;
  names: Map<string, string>;
  communities: Record<string, number>;
  groupsOn: boolean;
  onToggleGroups: (on: boolean) => void;
  selectedGroup: number | null;
  onSelectGroup: (g: number | null) => void;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
}) {
  const brokers = useMemo(() => computeBrokers(graph), [graph]);
  const weak = useMemo(() => weakTies(graph), [graph]);
  const stale = useMemo(() => staleTies(graph), [graph]);
  const spofs = useMemo(() => singlePointsOfFailure(graph), [graph]);
  const groups = useMemo(() => {
    const byGroup = new Map<number, string[]>();
    for (const [nid, g] of Object.entries(communities)) {
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(nid);
    }
    return [...byGroup.entries()].sort((a, b) => a[0] - b[0]);
  }, [communities]);

  const nameOf = (id: string) => names.get(id) ?? id;

  if (graph.nodes.length === 0) return null;

  return (
    <div className="rail-section">
      <h4>Network analysis</h4>

      <div className="row mt">
        <button
          type="button"
          className="chip"
          aria-pressed={groupsOn}
          onClick={() => onToggleGroups(!groupsOn)}
          title="Detect communities and show them as groups"
        >
          {groupsOn ? "Hide groups" : "Show groups"}
        </button>
      </div>
      {groupsOn && (
        <ul className="list mt">
          {groups.length === 0 ? (
            <li className="empty">No communities detected — the graph may be empty.</li>
          ) : (
            groups.map(([g, ids]) => (
              <li key={g}>
                <button
                  type="button"
                  className="btn-sm btn-ghost grow"
                  style={{ justifyContent: "flex-start" }}
                  aria-pressed={selectedGroup === g}
                  onClick={() => onSelectGroup(selectedGroup === g ? null : g)}
                  title={`${ids.length} members`}
                >
                  Group {g} · {ids.length}
                </button>
              </li>
            ))
          )}
        </ul>
      )}

      <h4 className="mt">Brokers</h4>
      {brokers.length === 0 ? (
        <p className="empty">No bridging people — nothing here connects separate clusters.</p>
      ) : (
        <ul className="list">
          {brokers.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                className="btn-sm btn-ghost grow"
                style={{ justifyContent: "flex-start" }}
                onClick={() => onSelectNode(b.id)}
                title={b.bridges ? `Bridges ${nameOf(b.bridges[0])} and ${nameOf(b.bridges[1])}` : "Bridge"}
              >
                <strong>{nameOf(b.id)}</strong>
                <span className="tiny mono"> · {b.score.toFixed(1)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <h4 className="mt">Weak ties · {weak.length}</h4>
      {weak.length === 0 ? (
        <p className="empty">No weak ties — every loaded edge is verified or freshly inferred.</p>
      ) : (
        <ul className="list">
          {weak.slice(0, 10).map(({ edge, reason }) => (
            <li key={edge.id}>
              <button
                type="button"
                className="btn-sm btn-ghost grow"
                style={{ justifyContent: "flex-start" }}
                onClick={() => onSelectEdge(edge.id)}
                title={reason}
              >
                <span className="mono">{edge.rel_type}</span>
                <span className="tiny"> · {reason}</span>
              </button>
            </li>
          ))}
          {weak.length > 10 && <li className="tiny">+ {weak.length - 10} more — filter to narrow down.</li>}
        </ul>
      )}

      <h4 className="mt">Stale ties · {stale.length}</h4>
      {stale.length === 0 ? (
        <p className="empty">No stale ties — no loaded edge has ended or sat unverified 10+ years.</p>
      ) : (
        <ul className="list">
          {stale.slice(0, 10).map(({ edge, reason }) => (
            <li key={edge.id}>
              <button
                type="button"
                className="btn-sm btn-ghost grow"
                style={{ justifyContent: "flex-start" }}
                onClick={() => onSelectEdge(edge.id)}
                title={reason}
              >
                <span className="mono">{edge.rel_type}</span>
                <span className="tiny"> · {reason}</span>
              </button>
            </li>
          ))}
          {stale.length > 10 && <li className="tiny">+ {stale.length - 10} more — filter to narrow down.</li>}
        </ul>
      )}

      <h4 className="mt">Single points of failure</h4>
      {spofs.length === 0 ? (
        <p className="empty">No single points of failure — removing any one node keeps the graph connected.</p>
      ) : (
        <ul className="list">
          {spofs.slice(0, 10).map((id) => (
            <li key={id}>
              <button
                type="button"
                className="btn-sm btn-ghost grow"
                style={{ justifyContent: "flex-start" }}
                onClick={() => onSelectNode(id)}
                title="Removing this node would disconnect the graph"
              >
                <strong>{nameOf(id)}</strong>
              </button>
            </li>
          ))}
          {spofs.length > 10 && <li className="tiny">+ {spofs.length - 10} more.</li>}
        </ul>
      )}
    </div>
  );
}
