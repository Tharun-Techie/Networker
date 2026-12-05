"use client";

import { NODE_TYPES, REL_CATEGORIES, REL_TYPES } from "@networker/shared";

export const CONFIDENCE_LEVELS = ["verified", "inferred", "unconfirmed"] as const;

export { NODE_TYPES, REL_TYPES, REL_CATEGORIES };

export default function FilterPanel({
  rel,
  setRel,
  depth,
  setDepth,
  since,
  setSince,
  until,
  setUntil,
  nodeTypes,
  setNodeTypes,
  confidence,
  setConfidence,
}: {
  rel: string[];
  setRel: (r: string[]) => void;
  depth: number;
  setDepth: (d: number) => void;
  since: string;
  setSince: (s: string) => void;
  until: string;
  setUntil: (s: string) => void;
  nodeTypes?: string[];
  setNodeTypes?: (t: string[]) => void;
  confidence?: string[];
  setConfidence?: (c: string[]) => void;
}) {
  const toggle = (r: string) =>
    setRel(rel.includes(r) ? rel.filter((x) => x !== r) : [...rel, r]);
  const toggleType = (t: string) => {
    if (!setNodeTypes || !nodeTypes) return;
    setNodeTypes(nodeTypes.includes(t) ? nodeTypes.filter((x) => x !== t) : [...nodeTypes, t]);
  };
  const selectCategory = (cat: string) =>
    setRel(Array.from(new Set([...rel, ...REL_CATEGORIES[cat]])));
  return (
    <>
      <div className="rail-section">
        <h4>Traversal</h4>
        <label className="flabel">Depth (1–3)</label>
        <input
          type="number"
          min={1}
          max={3}
          value={depth}
          onChange={(e) => setDepth(Math.max(1, Math.min(3, Number(e.target.value))))}
          style={{ width: "100%" }}
        />
        <div className="mt">
          <label className="flabel">Active since</label>
          <input
            type="date"
            value={since}
            onChange={(e) => setSince(e.target.value)}
            style={{ width: "100%" }}
          />
        </div>
        <div className="mt">
          <label className="flabel">Active until</label>
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
            style={{ width: "100%" }}
          />
        </div>
      </div>
      {nodeTypes && setNodeTypes && (
        <div className="rail-section">
          <h4>Node types</h4>
          {NODE_TYPES.map((t) => (
            <label key={t} className="checkline">
              <input type="checkbox" checked={nodeTypes.includes(t)} onChange={() => toggleType(t)} />{" "}
              {t}
            </label>
          ))}
        </div>
      )}
      {confidence && setConfidence && (
        <div className="rail-section">
          <h4>Confidence</h4>
          {CONFIDENCE_LEVELS.map((c) => (
            <label key={c} className="checkline">
              <input
                type="checkbox"
                checked={confidence.includes(c)}
                onChange={() =>
                  setConfidence(
                    confidence.includes(c)
                      ? confidence.filter((x) => x !== c)
                      : [...confidence, c],
                  )
                }
              />{" "}
              {c}
            </label>
          ))}
        </div>
      )}
      <div className="rail-section">
        <h4>Relationships</h4>
        <div className="row wrap">
          {Object.keys(REL_CATEGORIES).map((c) => (
            <button key={c} type="button" className="chip" onClick={() => selectCategory(c)}>
              + {c}
            </button>
          ))}
          <button type="button" className="chip" onClick={() => setRel([])}>
            clear
          </button>
        </div>
        <div className="mt">
          {REL_TYPES.map((r) => (
            <label key={r} className="checkline">
              <input type="checkbox" checked={rel.includes(r)} onChange={() => toggle(r)} />{" "}
              <span className="mono">{r}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  );
}
