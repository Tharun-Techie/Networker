"use client";

import Link from "next/link";
import { useState } from "react";
import DataTable from "@/components/ui/DataTable";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { api } from "@/lib/api";

interface EvidenceRow {
  id: string;
  title: string;
  source_url: string | null;
  page_ref: string | null;
  created_at: string;
}

/** Source management over the existing evidence-search API. */
export default function SourcesPage() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<EvidenceRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [searched, setSearched] = useState(false);

  const run = async () => {
    setErr("");
    setLoading(true);
    setSearched(true);
    try {
      setRows(await api.searchEvidence(q, 50));
    } catch (e) {
      setRows(null);
      setErr(e instanceof Error ? e.message : "Search failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="nw-main">
      <h2>Sources</h2>
      <p className="subtle">
        Evidence documents behind the graph&apos;s relationships. New sources are saved from{" "}
        <Link href="/add">+ Add</Link>.
      </p>

      <div className="card">
        <div className="row">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run()}
            placeholder="Search titles, quotes, URLs…"
            style={{ flex: 1 }}
          />
          <button className="btn-primary" onClick={run} disabled={loading}>
            Search
          </button>
        </div>
        <div className="mt">
          {err ? (
            <ErrorState message={err} onRetry={run} />
          ) : loading ? (
            <LoadingState text="Searching sources…" />
          ) : !searched ? (
            <EmptyState text="Type above to search saved sources." />
          ) : (
            <DataTable
              columns={[
                { key: "title", header: "Title", render: (r) => <strong>{r.title}</strong> },
                { key: "ref", header: "Page ref", render: (r) => r.page_ref ?? "—" },
                {
                  key: "url",
                  header: "URL",
                  render: (r) =>
                    r.source_url ? (
                      <a href={r.source_url} target="_blank" rel="noreferrer" className="mono tiny">
                        link
                      </a>
                    ) : (
                      "—"
                    ),
                },
                {
                  key: "added",
                  header: "Added",
                  render: (r) => new Date(r.created_at).toLocaleDateString(),
                },
                { key: "id", header: "ID", render: (r) => <span className="mono tiny">{r.id.slice(0, 8)}</span> },
              ]}
              rows={rows ?? []}
              rowKey={(r) => r.id}
              emptyText="No sources match."
            />
          )}
        </div>
      </div>
    </main>
  );
}
