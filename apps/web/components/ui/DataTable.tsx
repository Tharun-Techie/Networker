import type { ReactNode } from "react";

export interface Column<T> {
  key: string;
  header: string;
  numeric?: boolean;
  render: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  selectedKey?: string | null;
  onSelectRow?: (row: T) => void;
  emptyText?: string;
}

/**
 * Dense workstation table. Presentation only — sorting, paging, and data
 * fetching stay with the caller. Uses the .dtable token styles.
 */
export default function DataTable<T>({
  columns,
  rows,
  rowKey,
  selectedKey,
  onSelectRow,
  emptyText = "No rows.",
}: DataTableProps<T>) {
  if (rows.length === 0) return <p className="empty">{emptyText}</p>;
  return (
    <div className="dtable-wrap">
      <table className="dtable">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.numeric ? "num" : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const key = rowKey(row, i);
            return (
              <tr
                key={key}
                className={selectedKey === key ? "selected" : undefined}
                onClick={onSelectRow ? () => onSelectRow(row) : undefined}
                style={onSelectRow ? { cursor: "pointer" } : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={c.numeric ? "num" : undefined}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
