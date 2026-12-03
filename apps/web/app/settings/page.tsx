"use client";

import { useEffect, useState } from "react";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { api, type Stats } from "@/lib/api";

/**
 * Settings without fake controls: live service status, data census, and a
 * statement of the local-only posture. No secrets are displayed.
 */
export default function SettingsPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.stats().then(setStats).catch((e) => setErr(e instanceof Error ? e.message : "Failed to load status"));
  }, []);

  return (
    <main className="nw-main">
      <h2>Settings</h2>
      <p className="subtle">Local single-user instance. No sharing, no SaaS, no destructive actions here.</p>

      <div className="card">
        <h3>Services</h3>
        {err ? (
          <ErrorState message={err} onRetry={() => window.location.reload()} />
        ) : stats === null ? (
          <LoadingState text="Checking services…" />
        ) : (
          <dl className="kv">
            <dt>PostgreSQL (records)</dt>
            <dd>reachable · {stats.evidenceCount} evidence · {stats.notesCount} notes</dd>
            <dt>Neo4j (graph)</dt>
            <dd>
              {stats.neo4j_error ? (
                <>unreachable: {stats.neo4j_error}</>
              ) : (
                <>reachable · {stats.nodeTotal} nodes · {stats.edgeTotal} edges</>
              )}
            </dd>
            <dt>OpenSearch / MinIO</dt>
            <dd>optional · not required · search degrades to Neo4j full-text</dd>
          </dl>
        )}
      </div>

      <div className="card">
        <h3>Instance</h3>
        <dl className="kv">
          <dt>Mode</dt>
          <dd>single-user · local-first</dd>
          <dt>PostgreSQL</dt>
          <dd>version 16 · host port 5433 · persistent volume</dd>
          <dt>Neo4j</dt>
          <dd>version 5 Community · bolt 7687 · browser 7474 · persistent volume</dd>
          <dt>Destructive actions</dt>
          <dd>none available in the UI — volumes are never reset from here</dd>
        </dl>
      </div>
    </main>
  );
}
