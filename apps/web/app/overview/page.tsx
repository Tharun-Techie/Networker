"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Compass, FileUp, Network, Plus } from "lucide-react";
import DataTable from "@/components/ui/DataTable";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { profileHrefFor } from "@/components/EntityIndex";
import { api, type ActivityItem, type EntityListItem, type Stats } from "@/lib/api";

/**
 * Research starting point — not an analytics dashboard. Every number is a
 * live query; sections without a data source are honest empty states.
 */
export default function OverviewPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsErr, setStatsErr] = useState("");
  const [recent, setRecent] = useState<EntityListItem[] | null>(null);
  const [recentErr, setRecentErr] = useState("");
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [activityErr, setActivityErr] = useState("");

  useEffect(() => {
    api.stats().then(setStats).catch((e) => setStatsErr(e instanceof Error ? e.message : "Stats failed"));
    api
      .listEntities(undefined, 10)
      .then(setRecent)
      .catch((e) => setRecentErr(e instanceof Error ? e.message : "Failed to load entities"));
    api
      .activity(8)
      .then(setActivity)
      .catch((e) => setActivityErr(e instanceof Error ? e.message : "Failed to load activity"));
  }, []);

  const verified = stats ? (stats.byConfidence.verified ?? 0) : 0;
  const verifiedPct =
    stats && stats.edgeTotal > 0 ? Math.round((verified / stats.edgeTotal) * 100) : null;

  return (
    <main className="nw-main">
      <h2>Overview</h2>
      <p className="subtle">Your research workspace. Start with search, or jump back into the graph.</p>

      <div className="row wrap">
        <Link className="btn btn-primary" href="/">
          <Network size={14} /> Explore Graph
        </Link>
        <Link className="btn" href="/add">
          <Plus size={14} /> Add entity
        </Link>
        <Link className="btn" href="/import">
          <FileUp size={14} /> Import data
        </Link>
        <Link className="btn" href="/relationships">
          <Compass size={14} /> Find connections
        </Link>
      </div>

      <div className="card mt">
        <h3>Collection</h3>
        {statsErr ? (
          <ErrorState message={statsErr} onRetry={() => window.location.reload()} />
        ) : stats === null ? (
          <LoadingState text="Counting entities…" />
        ) : (
          <>
            <p>
              <strong>{stats.nodeTotal}</strong> entities · <strong>{stats.edgeTotal}</strong>{" "}
              relationships
              {verifiedPct !== null && (
                <>
                  {" "}· <strong>{verifiedPct}%</strong> verified
                </>
              )}{" "}
              · <strong>{stats.evidenceCount}</strong> evidence documents ·{" "}
              <strong>{stats.notesCount}</strong> notes
            </p>
            <p className="tiny">
              {Object.entries(stats.nodesByLabel)
                .map(([t, c]) => `${t}: ${c}`)
                .join(" · ") || "Graph is empty."}
              {stats.neo4j_error && (
                <>
                  {" "}Graph counts unavailable: {stats.neo4j_error} (Postgres counts above are
                  live.)
                </>
              )}
            </p>
          </>
        )}
      </div>

      <div className="card">
        <h3>Recently added entities</h3>
        {recentErr ? (
          <ErrorState message={recentErr} onRetry={() => window.location.reload()} />
        ) : recent === null ? (
          <LoadingState text="Loading entities…" />
        ) : recent.length === 0 ? (
          <EmptyState text="Nothing here yet. Add your first entity to start the graph." />
        ) : (
          <DataTable
            columns={[
              {
                key: "name",
                header: "Name",
                render: (r) => {
                  const href = profileHrefFor(r.label, r.id);
                  return href ? (
                    <Link href={href}>
                      <strong>{r.name}</strong>
                    </Link>
                  ) : (
                    <strong>{r.name}</strong>
                  );
                },
              },
              {
                key: "type",
                header: "Type",
                render: (r) => <span className={`badge b-type-${r.label ?? "Concept"}`}>{r.label ?? "?"}</span>,
              },
              {
                key: "added",
                header: "Added",
                render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
              },
            ]}
            rows={recent}
            rowKey={(r) => r.id}
          />
        )}
      </div>

      <div className="card">
        <h3>Recent activity</h3>
        {activityErr ? (
          <ErrorState message={activityErr} onRetry={() => window.location.reload()} />
        ) : activity === null ? (
          <LoadingState text="Loading activity…" />
        ) : activity.length === 0 ? (
          <EmptyState text="No research activity yet. Evidence you save and notes you write appear here." />
        ) : (
          <ul className="list">
            {activity.map((a) => (
              <li key={`${a.kind}-${a.id}`}>
                <span className="badge b-unconfirmed mono">{a.kind}</span>
                <span className="grow">{a.title}</span>
                <span className="tiny">{new Date(a.created_at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h3>Imports</h3>
        <EmptyState text="No imports yet. Bulk CSV, XLSX and JSON import arrives in Phase F — until then, add entities one by one." />
      </div>
    </main>
  );
}
