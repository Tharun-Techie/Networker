"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MapPin, X } from "lucide-react";
import { profileHrefFor } from "@/components/EntityIndex";
import LocationMap from "@/components/LocationMap";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { api, type LocationEntry } from "@/lib/api";

/**
 * Geographic intelligence (V4) from stored data only. The map renders stored
 * coordinates; free-text locations without coordinates stay fully usable in
 * the directory. Nothing is geocoded, invented, or sent anywhere.
 */
export default function LocationsPage() {
  const [entries, setEntries] = useState<LocationEntry[] | null>(null);
  const [unlocated, setUnlocated] = useState(0);
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [mappedOnly, setMappedOnly] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [tilesDown, setTilesDown] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .locations()
      .then((d) => {
        if (!live) return;
        setEntries(d.entries);
        setUnlocated(d.unlocated);
      })
      .catch((e) => {
        if (live) setErr(e instanceof Error ? e.message : "Failed to load locations");
      });
    return () => {
      live = false;
    };
  }, []);

  const labelsPresent = useMemo(() => {
    const s = new Set<string>();
    for (const e of entries ?? []) for (const en of e.entities) if (en.label) s.add(en.label);
    return [...s].sort();
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (entries ?? [])
      .filter((e) => (!q || e.location.toLowerCase().includes(q)))
      .filter((e) => (mappedOnly ? e.mapped > 0 : true))
      .map((e) => ({
        ...e,
        entities:
          typeFilter.length === 0 ? e.entities : e.entities.filter((en) => en.label && typeFilter.includes(en.label)),
      }))
      .filter((e) => e.entities.length > 0);
  }, [entries, query, mappedOnly, typeFilter]);

  const points = useMemo(
    () =>
      filtered
        .filter((e) => e.mapped > 0)
        .map((e) => {
          const mapped = e.entities.filter((en) => en.lat !== null && en.lng !== null);
          const lat = mapped.reduce((n, en) => n + (en.lat ?? 0), 0) / mapped.length;
          const lng = mapped.reduce((n, en) => n + (en.lng ?? 0), 0) / mapped.length;
          const byLabel = new Map<string, number>();
          for (const en of mapped) byLabel.set(en.label ?? "?", (byLabel.get(en.label ?? "?") ?? 0) + 1);
          const top = [...byLabel.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
          const mixed = byLabel.size > 1;
          return { key: e.location, name: e.location, lat, lng, count: mapped.length, label: mixed ? null : top };
        }),
    [filtered],
  );

  const selectedEntry = selected ? (filtered.find((e) => e.location === selected) ?? null) : null;
  const mappedCount = (entries ?? []).reduce((n, e) => n + e.mapped, 0);
  const invalidCount = (entries ?? []).reduce((n, e) => n + e.invalid, 0);

  const toggleType = (t: string) =>
    setTypeFilter((ts) => (ts.includes(t) ? ts.filter((x) => x !== t) : [...ts, t]));

  return (
    <main className="nw-main nw-explore">
      <div className="explorer hier">
        <section className="explorer-center" aria-label="Map workspace">
          <div className="explorer-toolbar">
            <span className="grow">
              <strong>Locations</strong>{" "}
              <span className="tiny mono">
                {filtered.length} places · {mappedCount} mapped · {unlocated} entities without location
                {invalidCount > 0 && <> · {invalidCount} invalid coordinates ignored</>}
              </span>
            </span>
            {tilesDown && <span className="tiny" style={{ color: "var(--warn)" }}>Map tiles unreachable — directory below still works.</span>}
          </div>

          <div className="explorer-canvas">
            {err ? (
              <div className="explorer-tree"><ErrorState message={err} onRetry={() => window.location.reload()} /></div>
            ) : entries === null ? (
              <div className="explorer-tree"><LoadingState text="Loading locations…" /></div>
            ) : points.length === 0 ? (
              <div className="explorer-tree">
                <EmptyState text="No stored coordinates to plot. The directory on the right lists every recorded place — add latitude/longitude attributes to map them." />
              </div>
            ) : (
              <LocationMap
                points={points}
                selectedKey={selected}
                onSelect={(key) => setSelected(key)}
                onTilesDown={() => setTilesDown(true)}
              />
            )}
          </div>

          <div className="explorer-status">
            <span>Coordinates are stored values, never geocoded here · sharing a place implies no relationship</span>
          </div>
        </section>

        <aside className="explorer-panel explorer-right" aria-label="Location directory">
          <div className="insp-section">
            <h4>Find a place</h4>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter places…"
              style={{ width: "100%" }}
            />
            <div className="row wrap mt">
              {labelsPresent.map((t) => (
                <label key={t} className="checkline">
                  <input type="checkbox" checked={typeFilter.includes(t)} onChange={() => toggleType(t)} /> {t}
                </label>
              ))}
            </div>
            <label className="checkline mt">
              <input type="checkbox" checked={mappedOnly} onChange={(e) => setMappedOnly(e.target.checked)} /> Only plotted places
            </label>
            <label className="checkline">
              <input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} /> Show personal names
            </label>
          </div>

          {selectedEntry ? (
            <LocationDetail
              entry={selectedEntry}
              showPeople={showPeople}
              onClose={() => setSelected(null)}
            />
          ) : (
            <div className="insp-section">
              <h4>Directory · {filtered.length}</h4>
              {filtered.length === 0 ? (
                <EmptyState text={entries && entries.length > 0 ? "No places match the filters." : "No recorded locations yet. Add a location attribute to any entity."} />
              ) : (
                <ul className="list">
                  {filtered.map((e) => (
                    <li key={e.location}>
                      <span className="grow">
                        <button type="button" className="btn-sm btn-ghost" style={{ justifyContent: "flex-start" }} onClick={() => setSelected(e.location)} title={e.mapped > 0 ? "Inspect on map" : "Inspect (not plotted)"}>
                          <strong><MapPin size={12} /> {e.location}</strong>
                        </button>
                        <br />
                        <span className="tiny">
                          {e.entities.length} entit{e.entities.length === 1 ? "y" : "ies"}
                          {e.mapped > 0 ? ` · plotted` : ` · not plotted`}
                          {e.invalid > 0 && ` · ${e.invalid} invalid`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {unlocated > 0 && <p className="tiny mt">{unlocated} entities carry no location at all.</p>}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

function LocationDetail({ entry, showPeople, onClose }: { entry: LocationEntry; showPeople: boolean; onClose: () => void }) {
  const mapped = entry.entities.filter((e) => e.lat !== null && e.lng !== null);
  const first = mapped[0];
  const people = entry.entities.filter((e) => e.label === "Person");
  const rest = entry.entities.filter((e) => e.label !== "Person");
  return (
    <>
      <div className="insp-section">
        <div className="row">
          <h3 className="grow" style={{ margin: 0 }}>{entry.location}</h3>
          <button type="button" className="btn-sm btn-ghost" onClick={onClose} title="Back to directory"><X size={13} /></button>
        </div>
        <dl className="kv">
          <div style={{ display: "contents" }}>
            <dt>Coordinates</dt>
            <dd className="mono">
              {first ? `${first.lat!.toFixed(4)}, ${first.lng!.toFixed(4)} (${first.coordSource === "linked" ? "via located_in link" : "stored on entity"})` : "None recorded — not plotted"}
            </dd>
          </div>
          <div style={{ display: "contents" }}>
            <dt>Entities here</dt>
            <dd>{entry.entities.length} ({mapped.length} plotted)</dd>
          </div>
          {entry.invalid > 0 && (
            <div style={{ display: "contents" }}>
              <dt>Data quality</dt>
              <dd>{entry.invalid} record{entry.invalid === 1 ? " has" : "s have"} out-of-range coordinates — ignored, not plotted.</dd>
            </div>
          )}
        </dl>
        <p className="tiny">Co-location implies no relationship. Verify ties in the graph before inferring any.</p>
      </div>
      <div className="insp-section">
        <h4>Organizations, institutions & places</h4>
        {rest.length === 0 ? (
          <p className="empty">None recorded here.</p>
        ) : (
          <ul className="list">
            {rest.map((e) => {
              const href = profileHrefFor(e.label, e.id);
              return (
                <li key={e.id}>
                  <span className={`badge b-type-${e.label ?? "Concept"}`}>{e.label ?? "?"}</span>
                  <span className="grow">
                    {href ? <Link href={href}><strong>{e.name}</strong></Link> : <strong>{e.name}</strong>}{" "}
                    <Link className="tiny" href={`/?node=${e.id}`}>Graph</Link>
                    {e.label === "Organization" && <> · <Link className="tiny" href={`/org/${e.id}/hierarchy`}>Hierarchy</Link></>}
                    {" · "}<Link className="tiny" href={`/timeline?node=${e.id}`}>Timeline</Link>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <h4 className="mt">People · {people.length}</h4>
        {people.length === 0 ? (
          <p className="empty">None recorded here.</p>
        ) : !showPeople ? (
          <p className="empty">Personal names hidden by default — enable “Show personal names” above to list them.</p>
        ) : (
          <ul className="list">
            {people.map((e) => (
              <li key={e.id}>
                <span className="badge b-type-Person">Person</span>
                <span className="grow">
                  <Link href={`/person/${e.id}`}><strong>{e.name}</strong></Link>{" "}
                  <Link className="tiny" href={`/?node=${e.id}`}>Graph</Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
