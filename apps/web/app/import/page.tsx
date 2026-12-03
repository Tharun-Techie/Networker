import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { EmptyState } from "@/components/ui/States";

/**
 * Import placeholder (Phase F). Describes exactly what bulk import will do
 * and points at the working manual path — no fake controls.
 */
export default function ImportPage() {
  return (
    <main className="nw-main">
      <h2>Import Data</h2>
      <p className="subtle">
        Bulk import lands in Phase F. Until then, entities and relationships are added one by
        one with full provenance.
      </p>

      <div className="card">
        <h3>What bulk import will include</h3>
        <ul className="list">
          {[
            "CSV, XLSX and JSON file inspection and column mapping",
            "Validation and entity normalization before anything is written",
            "Duplicate detection with human review — ambiguous entities are never auto-merged",
            "Import preview with explicit confirmation, then an execution report",
            "Original source files and provenance preserved",
          ].map((t) => (
            <li key={t}>
              <span className="grow">{t}</span>
            </li>
          ))}
        </ul>
        <p className="mt">
          <Link className="btn btn-primary" href="/add">
            Add manually instead <ArrowRight size={13} />
          </Link>
        </p>
      </div>

      <div className="card">
        <h3>Import history</h3>
        <EmptyState text="No imports yet." />
      </div>
    </main>
  );
}
