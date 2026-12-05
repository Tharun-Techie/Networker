"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import CytoscapeCanvas from "@/components/CytoscapeCanvas";
import NodePicker from "@/components/NodePicker";
import Typeahead from "@/components/Typeahead";
import { NODE_TYPES } from "@networker/shared";
import { api, type EntityRow, type GraphNode, type GraphResult, type SearchHit } from "@/lib/api";

export default function SearchPage() {
  return (
    <Suspense>
      <SearchInner />
    </Suspense>
  );
}

function SearchInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [nodeA, setNodeA] = useState<GraphNode | null>(null);
  const [nodeB, setNodeB] = useState<GraphNode | null>(null);
  const [facetAnchor, setFacetAnchor] = useState<GraphNode | null>(null);
  const [facetType, setFacetType] = useState<string>("Person");
  const [facetAlso, setFacetAlso] = useState<GraphNode | null>(null);
  const [facetRows, setFacetRows] = useState<EntityRow[] | null>(null);
  const [facetErr, setFacetErr] = useState("");
  const [facetLoading, setFacetLoading] = useState(false);

  const runFaceted = async () => {
    if (!facetAnchor) return;
    setFacetErr("");
    setFacetLoading(true);
    try {
      const first = await api.entities({
        connected_to: facetAnchor.id,
        connected_label: facetType,
        pageSize: 100,
      });
      let rows = first.rows;
      if (facetAlso) {
        const second = await api.entities({ connected_to: facetAlso.id, pageSize: 100 });
        const ids = new Set(second.rows.map((r) => r.id));
        rows = rows.filter((r) => ids.has(r.id));
      }
      setFacetRows(rows);
    } catch (e) {
      setFacetErr(e instanceof Error ? e.message : "Faceted search failed");
      setFacetRows([]);
    } finally {
      setFacetLoading(false);
    }
  };

  const openInGraph = (id: string) => {
    try {
      window.sessionStorage.setItem("nw.openEgo", id);
    } catch {
      /* handoff is a convenience */
    }
    router.push("/");
  };

  const [searchErr, setSearchErr] = useState("");
  const runSearch = (query: string) => {
    setSearchErr("");
    api
      .search(query)
      .then(setHits)
      .catch((e) => setSearchErr(e instanceof Error ? e.message : "Search failed"));
  };

  // Deep links (sidebar search, index pages) carry ?q= and run on arrival.
  useEffect(() => {
    const initial = searchParams.get("q");
    if (initial && initial.trim()) {
      setQ(initial);
      runSearch(initial);
    }
    // Run once on arrival; later edits are user-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [label, setLabel] = useState("");
  const [result, setResult] = useState<GraphResult>({ nodes: [], edges: [] });

  const run = (fn: Promise<GraphResult>, what: string) =>
    fn
      .then((r) => {
        setResult(r);
        setLabel(what);
      })
      .catch(() => {});

  const pairReady = nodeA && nodeB;

  return (
    <>
      <main className="nw-main">
        <h2>Search / Query</h2>
        <p className="subtle">Fuzzy name search, then relationship queries between any two nodes.</p>

        <div className="card">
          <div className="row">
            <Typeahead
              placeholder="Type a name for full results…"
              fetchOptions={async (query, signal) => {
                const res = await fetch(
                  `/api/search?q=${encodeURIComponent(query)}&limit=8`,
                  { signal },
                );
                if (!res.ok) throw new Error("search failed");
                const items = (await res.json()) as SearchHit[];
                return items.map((h) => ({
                  id: h.id,
                  primary: h.name,
                  secondary: `${h.fuzzy ? "~ fuzzy · " : ""}match ${h.score.toFixed(2)}`,
                  badge: h.label,
                }));
              }}
              onQueryChange={setQ}
              onSelect={(opt) => {
                setQ(opt.primary);
                runSearch(opt.primary);
              }}
            />
            <button className="btn-primary" onClick={() => runSearch(q)}>
              Search
            </button>
          </div>
          {searchErr && <div className="err">{searchErr}</div>}
          {hits.length > 0 && (
            <ul className="list">
              {hits.map((h) => (
                <li key={h.id}>
                  <span className={`badge b-type-${h.label}`}>{h.label}</span>
                  <Link
                    className="grow"
                    href={h.label === "Organization" ? `/org/${h.id}` : `/person/${h.id}`}
                  >
                    <strong>{h.name}</strong>
                  </Link>
                  <span className="tiny mono">{h.score.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <h3>Relationship queries</h3>
          <p className="tiny">
            Pick two nodes by name — no IDs needed. Example:{" "}
            <span className="mono">Tata Motors</span> + <span className="mono">TCS</span>
          </p>
          <div className="row wrap">
            <div style={{ flex: 1, minWidth: 240 }}>
              <NodePicker label="Node A" value={nodeA} onPick={setNodeA} />
            </div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <NodePicker label="Node B" value={nodeB} onPick={setNodeB} />
            </div>
          </div>
          <div className="row wrap mt">
            <button
              disabled={!pairReady}
              onClick={() => pairReady && run(api.common(nodeA!.id, nodeB!.id), "Common connections")}
            >
              Common connections
            </button>
            <button
              disabled={!pairReady}
              onClick={() => pairReady && run(api.path(nodeA!.id, nodeB!.id), "Shortest path")}
            >
              Shortest path
            </button>
            <button
              className="btn-primary"
              disabled={!pairReady}
              onClick={() =>
                pairReady && run(api.connectors(nodeA!.id, nodeB!.id), "People connecting A and B")
              }
            >
              Who connects A and B?
            </button>
            <button
              disabled={!pairReady}
              onClick={() =>
                pairReady && run(api.sharedEmployment(nodeA!.id, nodeB!.id), "Worked at both")
              }
            >
              Worked at both (orgs)
            </button>
          </div>
        </div>

        <div className="card">
          <h3>Faceted query</h3>
          <p className="tiny">
            Answer questions like “people at org X connected to family Y”. Pick an anchor, a
            target type, and optionally a second anchor to intersect.
          </p>
          <div className="row wrap">
            <div style={{ flex: 1, minWidth: 240 }}>
              <NodePicker label="Anchor entity" value={facetAnchor} onPick={setFacetAnchor} />
            </div>
            <div style={{ minWidth: 160 }}>
              <label className="flabel">Target type</label>
              <select
                value={facetType}
                onChange={(e) => setFacetType(e.target.value)}
                style={{ font: "inherit", padding: 6, borderRadius: 6 }}
              >
                {NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 240 }}>
              <NodePicker label="Also connected to (optional)" value={facetAlso} onPick={setFacetAlso} />
            </div>
          </div>
          <div className="row wrap mt">
            <button className="btn-primary" disabled={!facetAnchor || facetLoading} onClick={() => void runFaceted()}>
              {facetLoading ? "Searching…" : "Run faceted query"}
            </button>
          </div>
          {facetErr && <div className="err">{facetErr}</div>}
          {facetRows !== null && (
            <ul className="list mt">
              {facetRows.length === 0 ? (
                <li className="empty">No entities match — try a different anchor or type.</li>
              ) : (
                facetRows.map((r) => (
                  <li key={r.id}>
                    <span className={`badge b-type-${r.label}`}>{r.label}</span>
                    <span className="grow">
                      <strong>{r.name}</strong>
                      <span className="tiny"> · {r.relCount} relationships</span>
                    </span>
                    <button type="button" className="btn-sm" onClick={() => openInGraph(r.id)}>
                      Open in graph
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>

        {(label || result.nodes.length > 0) && (
          <div className="card">
            <h3>
              {label || "Result"}{" "}
              <span className="tiny">
                {result.nodes.length} nodes · {result.edges.length} edges
              </span>
            </h3>
            <CytoscapeCanvas nodes={result.nodes} edges={result.edges} />
          </div>
        )}
      </main>
    </>
  );
}
