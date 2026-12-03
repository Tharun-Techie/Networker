"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import DataTable from "./ui/DataTable";
import { EmptyState, ErrorState, LoadingState } from "./ui/States";
import { api, type EntityListItem } from "@/lib/api";

/** Canonical profile route for an entity label, or null when Phase D hasn't built it yet. */
export function profileHrefFor(label: string | undefined, id: string): string | null {
  if (label === "Organization") return `/org/${id}`;
  if (label === "Person") return `/person/${id}`;
  return null;
}

/** Shared index layout for People / Organizations / Institutions. */
export default function EntityIndex({
  title,
  blurb,
  label,
}: {
  title: string;
  blurb: string;
  label: string;
}) {
  const [rows, setRows] = useState<EntityListItem[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setRows(null);
    setErr("");
    api
      .listEntities(label, 200)
      .then(setRows)
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load entities"));
  }, [label]);

  return (
    <main className="nw-main">
      <h2>{title}</h2>
      <p className="subtle">{blurb}</p>
      {err ? (
        <ErrorState message={err} onRetry={() => window.location.reload()} />
      ) : rows === null ? (
        <LoadingState text={`Loading ${title.toLowerCase()}…`} />
      ) : rows.length === 0 ? (
        <EmptyState text={`No ${title.toLowerCase()} yet. Add the first one via + Add.`} />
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
                  <span>
                    <strong>{r.name}</strong>{" "}
                    <Link className="tiny" href={`/search?q=${encodeURIComponent(r.name)}`}>
                      Open in Search
                    </Link>
                  </span>
                );
              },
            },
            {
              key: "added",
              header: "Added",
              render: (r) =>
                r.created_at ? new Date(r.created_at).toLocaleDateString() : "—",
            },
            {
              key: "id",
              header: "ID",
              render: (r) => <span className="mono tiny">{r.id}</span>,
            },
          ]}
          rows={rows}
          rowKey={(r) => r.id}
          emptyText={`No ${title.toLowerCase()} yet.`}
        />
      )}
    </main>
  );
}
