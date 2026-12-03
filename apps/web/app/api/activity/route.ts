import { toResponse } from "@/lib/api-error";
import { getPool } from "@/lib/pg";

export const runtime = "nodejs";

/**
 * Recent research activity: latest evidence documents and personal notes,
 * newest first. Sources that don't exist (imports, jobs) are omitted —
 * the UI shows honest empty states for those instead.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 10) || 10, 50));
    const { rows } = await getPool().query(
      `SELECT id, title, NULL AS node_id, 'evidence' AS kind, created_at
         FROM evidence_documents
       UNION ALL
       SELECT id, LEFT(body, 140) AS title, node_id, 'note' AS kind, created_at
         FROM notes
       ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return Response.json(
      rows.map((r) => {
        const row = r as Record<string, unknown>;
        return { ...row, id: String(row.id) };
      }),
    );
  } catch (err) {
    return toResponse(err);
  }
}
