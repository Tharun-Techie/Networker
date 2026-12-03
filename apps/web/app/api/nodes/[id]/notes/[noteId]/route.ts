import { notFound, toResponse } from "@/lib/api-error";
import { getPool } from "@/lib/pg";
import { noteUpdateSchema, parseOr400 } from "@/lib/validation";

export const runtime = "nodejs";

function rowToNote(row: Record<string, unknown>) {
  return { ...row, id: String(row.id) };
}

/** Edit a personal note (scoped to its entity so IDs cannot wander). */
export async function PATCH(
  req: Request,
  { params }: { params: { id: string; noteId: string } },
) {
  try {
    const body = parseOr400(noteUpdateSchema, await req.json());
    const { rows } = await getPool().query(
      `UPDATE notes SET body = $1, updated_at = now()
       WHERE id = $2 AND node_id = $3
       RETURNING id, node_id, body, created_by, created_at, updated_at`,
      [body.body, params.noteId, params.id],
    );
    if (rows.length === 0) throw notFound("note not found");
    return Response.json(rowToNote(rows[0] as Record<string, unknown>));
  } catch (err) {
    return toResponse(err);
  }
}

/** Delete a personal note (scoped to its entity). */
export async function DELETE(_req: Request, { params }: { params: { id: string; noteId: string } }) {
  try {
    const { rowCount } = await getPool().query(
      `DELETE FROM notes WHERE id = $1 AND node_id = $2`,
      [params.noteId, params.id],
    );
    if (rowCount === 0) throw notFound("note not found");
    return Response.json({ deleted: params.noteId });
  } catch (err) {
    return toResponse(err);
  }
}
