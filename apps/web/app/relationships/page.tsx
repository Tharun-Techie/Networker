"use client";

import Link from "next/link";
import { useState } from "react";
import CytoscapeCanvas from "@/components/CytoscapeCanvas";
import NodePicker from "@/components/NodePicker";
import DataTable from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/States";
import { api, type GraphNode, type GraphResult } from "@/lib/api";

/**
 * Relationship discovery: common connections, shortest paths, connectors,
 * shared employment. Pairwise queries over the live graph.
 */
export default function RelationshipsPage() {
  const [nodeA, setNodeA] = useState<GraphNode | null>(null);
  const [nodeB, setNodeB] = useState<GraphNode | null>(null);
  const [result, setResult] = useState<GraphResult>({ nodes: [], edges: [] });
  const [label, setLabel] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const run = async (fn: Promise<GraphResult>, what: string) => {
    setErr("");
    setLoading(true);
    try {
      setResult(await fn);
      setLabel(what);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Query failed");
    } finally {
      setLoading(false);
    }
  };

  const pairReady = nodeA && nodeB;
  const names = new Map(result.nodes.map((n) => [n.id, n.name]));
  const nameOf = (id: string) => names.get(id) ?? id;

  return (
    <main className="nw-main">
      <h2>Relationships</h2>
      <p className="subtle">
        Pick two nodes by name and discover how they connect. Entity profiles live under{" "}
        <Link href="/people">People</Link> and <Link href="/organizations">Organizations</Link>.
      </p>

      <div className="card">
        <div className="row wrap">
          <div style={{ flex: 1, minWidth: 240 }}>
            <NodePicker label="Node A" value={nodeA} onPick={setNodeA} />
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <NodePicker label="Node B" value={nodeB} onPick={setNodeB} />
          </div>
        </div>
        <div className="row wrap mt">
          <button disabled={!pairReady || loading} onClick={() => pairReady && run(api.common(nodeA!.id, nodeB!.id), "Common connections")}>
            Common connections
          </button>
          <button disabled={!pairReady || loading} onClick={() => pairReady && run(api.path(nodeA!.id, nodeB!.id), "Shortest path")}>
            Shortest path
          </button>
          <button disabled={!pairReady || loading} onClick={() => pairReady && run(api.connectors(nodeA!.id, nodeB!.id), "People connecting A and B")} className="btn-primary">
            Who connects A and B?
          </button>
          <button disabled={!pairReady || loading} onClick={() => pairReady && run(api.sharedEmployment(nodeA!.id, nodeB!.id), "Worked at both")}>
            Worked at both
          </button>
        </div>
        {err && <ErrorState message={err} />}
        {loading && <p className="empty"><span className="spinner" aria-hidden="true" /> Running query…</p>}
      </div>

      {(label || result.nodes.length > 0) && (
        <>
          <div className="card">
            <h3>
              {label || "Result"}{" "}
              <span className="tiny">
                {result.nodes.length} nodes · {result.edges.length} edges
              </span>
            </h3>
            <CytoscapeCanvas nodes={result.nodes} edges={result.edges} />
          </div>
          <div className="card">
            <h3>Relationships found</h3>
            <DataTable
              columns={[
                { key: "rel", header: "Relationship", render: (e) => <span className="badge b-type-Organization mono">{e.rel_type}</span> },
                { key: "from", header: "From", render: (e) => nameOf(e.from_id) },
                { key: "to", header: "To", render: (e) => nameOf(e.to_id) },
                {
                  key: "conf",
                  header: "Confidence",
                  render: (e) => (
                    <span className={`badge ${e.confidence === "verified" ? "b-verified" : e.confidence === "inferred" ? "b-inferred" : "b-unconfirmed"}`}>
                      {e.confidence}
                    </span>
                  ),
                },
                { key: "src", header: "Source", render: (e) => <span className="mono tiny">{e.source}</span> },
              ]}
              rows={result.edges}
              rowKey={(e) => e.id}
              emptyText="No relationships in this result."
            />
          </div>
        </>
      )}
    </main>
  );
}
