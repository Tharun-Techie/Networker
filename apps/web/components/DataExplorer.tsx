"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckSquare, ChevronLeft, ChevronRight, Columns3, Download, Square } from "lucide-react";

export interface ExplorerColumn<T> {
  key: string;
  header: string;
  numeric?: boolean;
  sortable?: boolean;
  defaultVisible?: boolean;
  render: (row: T) => React.ReactNode;
  exportValue: (row: T) => unknown;
}

export interface SortSpec {
  key: string;
  dir: "asc" | "desc";
}

interface Prefs {
  visible: string[] | null;
  order: string[] | null;
  widths: Record<string, number>;
  pageSize: number;
}

function loadPrefs(storageKey: string): Prefs | null {
  try {
    const raw = window.localStorage.getItem(`networker.table.${storageKey}`);
    return raw ? (JSON.parse(raw) as Prefs) : null;
  } catch {
    return null;
  }
}

/** Page-size choice persisted across visits; pages initialize state with this. */
export function loadTablePageSize(storageKey: string, fallback = 25): number {
  const p = loadPrefs(storageKey);
  return p && typeof p.pageSize === "number" && p.pageSize >= 1 && p.pageSize <= 100 ? p.pageSize : fallback;
}

/**
 * Generic research table: visibility/reorder/resize, click + shift-click
 * multi-sort, pagination, row + bulk selection. Server owns search, filter,
 * sort and paging — this component never filters rows itself.
 */
export default function DataExplorer<T>({
  storageKey,
  columns,
  rows,
  rowKey,
  total,
  page,
  pageSize,
  onPage,
  onPageSize,
  sort,
  onSort,
  selection,
  onToggleRow,
  onTogglePage,
  onSelectMatching,
  matchingCount,
  onExportFiltered,
  onExportSelected,
  onRowOpen,
  emptyText,
}: {
  storageKey: string;
  columns: ExplorerColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  sort: SortSpec[];
  onSort: (sort: SortSpec[]) => void;
  selection: Set<string>;
  onToggleRow: (key: string) => void;
  onTogglePage: (select: boolean) => void;
  onSelectMatching: () => void;
  matchingCount: number;
  onExportFiltered: () => void;
  onExportSelected: () => void;
  onRowOpen?: (row: T) => void;
  emptyText: string;
}) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPrefs(loadPrefs(storageKey));
  }, [storageKey]);
  useEffect(() => {
    if (prefs) {
      try {
        window.localStorage.setItem(`networker.table.${storageKey}`, JSON.stringify(prefs));
      } catch {
        /* private mode */
      }
    }
  }, [prefs, storageKey]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const order = useMemo(() => {
    const keys = columns.map((c) => c.key);
    const saved = prefs?.order?.filter((k) => keys.includes(k)) ?? [];
    return [...saved, ...keys.filter((k) => !saved.includes(k))];
  }, [columns, prefs]);
  const visibleSet = useMemo(() => {
    if (!prefs?.visible) return new Set(columns.filter((c) => c.defaultVisible !== false).map((c) => c.key));
    return new Set(prefs.visible);
  }, [columns, prefs]);
  const visibleCols = order.map((k) => columns.find((c) => c.key === k)!).filter((c) => c && visibleSet.has(c.key));
  const widths = prefs?.widths ?? {};
  const effectivePageSize = pageSize;

  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => ({ visible: null, order: null, widths: {}, pageSize, ...(p ?? {}), ...patch }));

  const toggleHeaderSort = (key: string, additive: boolean) => {
    const existing = sort.find((s) => s.key === key);
    if (!existing) {
      onSort(additive ? [...sort, { key, dir: "asc" }] : [{ key, dir: "asc" }]);
    } else if (existing.dir === "asc") {
      onSort(additive ? sort.map((s) => (s.key === key ? { ...s, dir: "desc" as const } : s)) : [{ key, dir: "desc" as const }]);
    } else {
      onSort(sort.filter((s) => s.key !== key));
    }
  };

  const moveCol = (key: string, delta: -1 | 1) => {
    const idx = order.indexOf(key);
    const j = idx + delta;
    if (idx < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    [next[idx], next[j]] = [next[j]!, next[idx]!];
    updatePrefs({ order: next });
  };

  const onResizeStart = (e: React.MouseEvent, key: string, current: number) => {
    e.preventDefault();
    const startX = e.clientX;
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(60, Math.min(600, current + (ev.clientX - startX)));
      setPrefs((p) => ({ visible: null, order: null, widths: {}, pageSize, ...(p ?? {}), widths: { ...((p ?? {}).widths ?? {}), [key]: w } }));
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  const pageKeys = rows.map(rowKey);
  const allPageSelected = pageKeys.length > 0 && pageKeys.every((k) => selection.has(k));
  const pages = Math.max(1, Math.ceil(total / effectivePageSize));

  return (
    <div>
      <div className="row wrap" style={{ marginBottom: 8 }}>
        <div style={{ position: "relative" }} ref={menuRef}>
          <button type="button" className="btn-sm" onClick={() => setMenuOpen(!menuOpen)} title="Columns: show, hide, reorder, reset">
            <Columns3 size={13} /> Columns
          </button>
          {menuOpen && (
            <div className="colmenu">
              {order.map((k) => {
                const c = columns.find((x) => x.key === k)!;
                return (
                  <div key={k} className="row" style={{ padding: "3px 8px" }}>
                    <label className="checkline grow" style={{ margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={visibleSet.has(k)}
                        onChange={() =>
                          updatePrefs({ visible: visibleSet.has(k) ? [...visibleSet].filter((x) => x !== k) : [...visibleSet, k] })
                        }
                      />{" "}
                      {c.header}
                    </label>
                    <button type="button" className="btn-sm btn-ghost" onClick={() => moveCol(k, -1)} title="Move left"><ChevronLeft size={13} /></button>
                    <button type="button" className="btn-sm btn-ghost" onClick={() => moveCol(k, 1)} title="Move right"><ChevronRight size={13} /></button>
                  </div>
                );
              })}
              <div style={{ padding: 8, borderTop: "1px solid var(--line)" }}>
                <button
                  type="button" className="btn-sm"
                  onClick={() => updatePrefs({ visible: null, order: null, widths: {} })}
                >
                  Reset columns
                </button>
              </div>
            </div>
          )}
        </div>
        <span className="tiny">
          {total} result{total === 1 ? "" : "s"} · {selection.size} selected
        </span>
        <span className="grow" />
        <button type="button" className="btn-sm" onClick={onExportFiltered} disabled={total === 0} title="Export all filtered rows with visible columns">
          <Download size={13} /> Export filtered
        </button>
        <button type="button" className="btn-sm" onClick={onExportSelected} disabled={selection.size === 0} title="Export selected rows with visible columns">
          <Download size={13} /> Export selected ({selection.size})
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="empty">{emptyText}</p>
      ) : (
        <div className="dtable-wrap">
          <table className="dtable">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <button
                    type="button" className="btn-sm btn-ghost" style={{ padding: "2px 6px" }}
                    onClick={() => onTogglePage(!allPageSelected)}
                    title={allPageSelected ? "Deselect page" : "Select page"}
                  >
                    {allPageSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                </th>
                {visibleCols.map((c) => {
                  const spec = sort.find((s) => s.key === c.key);
                  const rank = sort.findIndex((s) => s.key === c.key);
                  return (
                    <th key={c.key} className={c.numeric ? "num" : undefined} style={widths[c.key] ? { width: widths[c.key], minWidth: widths[c.key] } : undefined}>
                      {c.sortable ? (
                        <button
                          type="button" className="btn-sm btn-ghost" style={{ padding: "2px 6px", fontWeight: 700, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em" }}
                          onClick={(e) => toggleHeaderSort(c.key, e.shiftKey)}
                          title={`Sort by ${c.header} (Shift-click for multi-column)`}
                        >
                          {c.header}{" "}
                          {spec ? (
                            spec.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : (
                            <ArrowUpDown size={12} />
                          )}
                          {rank > 0 && <span className="tiny">{rank + 1}</span>}
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em" }}>{c.header}</span>
                      )}
                      <span className="th-resize" onMouseDown={(e) => onResizeStart(e, c.key, widths[c.key] ?? 150)} title="Drag to resize" />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = rowKey(row);
                return (
                  <tr key={key} className={selection.has(key) ? "selected" : undefined} onClick={() => onRowOpen?.(row)} style={onRowOpen ? { cursor: "pointer" } : undefined}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selection.has(key)} onChange={() => onToggleRow(key)} aria-label="Select row" />
                    </td>
                    {visibleCols.map((c) => (
                      <td key={c.key} className={c.numeric ? "num" : undefined}>{c.render(row)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="row wrap mt">
        <label className="tiny">
          Per page{" "}
          <select
            value={effectivePageSize}
            onChange={(e) => {
              const size = Number(e.target.value);
              updatePrefs({ pageSize: size });
              onPageSize(size);
            }}
            style={{ font: "inherit", padding: 4, borderRadius: 6 }}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={13} /> Prev</button>
        <span className="tiny">Page {page} of {pages}</span>
        <button type="button" className="btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next <ChevronRight size={13} /></button>
        <span className="grow" />
        {matchingCount <= 1000 ? (
          <button type="button" className="btn-sm btn-ghost" onClick={onSelectMatching} title="Select every row matching the current filters (up to 1000)">
            Select all {matchingCount} matching
          </button>
        ) : (
          <span className="tiny" title="Too many to bulk-select safely — narrow the filters">Bulk select disabled over 1000 matches</span>
        )}
      </div>
    </div>
  );
}
