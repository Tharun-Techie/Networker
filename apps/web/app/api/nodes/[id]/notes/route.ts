import { toResponse } from "@/lib/api-error";
import { getPool } from "@/lib/pg";
import { noteCreateSchema, parseOr400 } from "@/lib/validation";

export const runtime = "nodejs";

function rowToNote(row: Record<string, unknown>) {
  return { ...row, id: String(row.id) };
}

/** List personal notes for one graph entity, oldest first. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const { rows } = await getPool().query(
      `SELECT id, node_id, body, created_by, created_at, updated_at
         FROM notes WHERE node_id = $1 ORDER BY created_at ASC`,
      [params.id],
    );
    return Response.json(rows.map(rowToNote));
  } catch (err) {
    return toResponse(err);
  }
}

/** Add a personal note to a graph entity. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const body = parseOr400(noteCreateSchema, await req.json());
    const { rows } = await getPool().query(
      `INSERT INTO notes (node_id, body, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, node_id, body, created_by, created_at, updated_at`,
      [params.id, body.body, body.created_by ?? null],
    );
    return Response.json(rowToNote(rows[0] as Record<string, unknown>), { status: 201 });
  } catch (err) {
    return toResponse(err);
  }
}
