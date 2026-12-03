"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

/** Resolves evidence IDs to titles, falling back to raw IDs when unresolvable. */
export default function EvidenceRefs({ ids }: { ids: string[] }) {
  const uniq = useMemo(() => [...new Set(ids)].slice(0, 8), [ids]);
  const [titles, setTitles] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let live = true;
    setTitles({});
    if (uniq.length === 0) return;
    Promise.all(
      uniq.map((id) =>
        api
          .evidence(id)
          .then((d) => ({ id, title: d.title }))
          .catch(() => ({ id, title: null })),
      ),
    ).then((rows) => {
      if (!live) return;
      const m: Record<string, string | null> = {};
      for (const r of rows) m[r.id] = r.title;
      setTitles(m);
    });
    return () => {
      live = false;
    };
  }, [uniq]);
  if (uniq.length === 0) return <p className="empty">No linked evidence.</p>;
  return (
    <ul className="list">
      {uniq.map((id) => (
        <li key={id}>
          <span className="grow">
            {titles[id] ?? <span className="mono">{id}</span>}
            {titles[id] && <span className="tiny mono"> · {id.slice(0, 8)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
