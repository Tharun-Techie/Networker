import { toResponse } from "@/lib/api-error";
import { getStats } from "@/lib/graph";
import { getPool } from "@/lib/pg";

export const runtime = "nodejs";

/**
 * Graph census + relational counts for the overview. Neo4j failures degrade
 * to a Postgres-only payload (with neo4j_error) instead of a 503.
 */
export async function GET() {
  try {
    const [ev, notes] = await Promise.all([
      getPool().query("SELECT count(*)::int AS c FROM evidence_documents"),
      getPool().query("SELECT count(*)::int AS c FROM notes"),
    ]);
    const base = {
      evidenceCount: Number(ev.rows[0]?.c ?? 0),
      notesCount: Number(notes.rows[0]?.c ?? 0),
    };
    try {
      return Response.json({ ...base, ...(await getStats()), neo4j_error: null });
    } catch (err) {
      return Response.json({
        ...base,
        nodesByLabel: {},
        nodeTotal: 0,
        edgeTotal: 0,
        byConfidence: {},
        neo4j_error: err instanceof Error ? err.message : String(err),
      });
    }
  } catch (err) {
    return toResponse(err);
  }
}
