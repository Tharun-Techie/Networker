"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import Typeahead from "./Typeahead";
import type { SearchHit } from "@/lib/api";

/** Global entity search. Reuses /api/search — no second implementation. */
export default function GlobalSearch() {
  const router = useRouter();
  const [err, setErr] = useState("");

  return (
    <div className="globalsearch">
      <Typeahead
        placeholder="Search people, organizations, institutions…"
        fetchOptions={async (q, signal) => {
          setErr("");
          try {
            const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=8`, { signal });
            if (!res.ok) throw new Error(`search failed (${res.status})`);
            const hits = (await res.json()) as SearchHit[];
            return hits.map((h) => ({
              id: h.id,
              primary: h.name,
              secondary: `match ${h.score.toFixed(2)}`,
              badge: h.label,
            }));
          } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") throw e;
            setErr(e instanceof Error ? e.message : "Search failed");
            return [];
          }
        }}
        onSelect={(opt) => {
          if (opt.badge === "Organization") router.push(`/org/${opt.id}`);
          else if (opt.badge === "Person") router.push(`/person/${opt.id}`);
          else router.push(`/search?q=${encodeURIComponent(opt.primary)}`);
        }}
      />
      {err && (
        <span className="tiny" role="alert" style={{ color: "var(--danger)" }}>
          {err}
        </span>
      )}
    </div>
  );
}
