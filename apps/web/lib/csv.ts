/**
 * Shared CSV export: respects the caller's filtered rows and visible columns,
 * and neutralizes formula injection (leading = + - @, and DDE payloads).
 */
export function sanitizeCell(value: unknown): string {
  let s = String(value ?? "");
  // Prefix values that spreadsheet apps would interpret as formulas.
  if (/^[=+\-@\t\r]/.test(s) || /^(DDE|HYPERLINK|CMD|MSEXCEL)/i.test(s)) {
    s = "'" + s;
  }
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(sanitizeCell).join(",")];
  for (const r of rows) lines.push(r.map(sanitizeCell).join(","));
  return lines.join("\n");
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  const blob = new Blob([toCsv(headers, rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
