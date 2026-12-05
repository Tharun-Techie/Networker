import { toGraphResponse } from "@/lib/api-error";
import { listEntitiesPaged } from "@/lib/graph";
import { getPool } from "@/lib/pg";
import { z } from "zod";
import { parseOr400 } from "@/lib/validation";

export const runtime = "nodejs";

const querySchema = z.object({
  search: z.string().max(200).optional(),
  label: z.string().max(64).optional(),
  location: z.string().max(200).optional(),
  minRels: z.coerce.number().int().min(0).max(100000).optional(),
  connected_to: z.string().max(200).optional(),
  connected_label: z.string().max(64).optional(),
  sort: z.string().max(60).regex(/^[a-z,]+$/).optional(),
  dir: z.string().max(60).regex(/^[a-z,]+$/).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Server-side entity listing with search, filters, stable sort and
 * pagination. Notes counts are joined in one batched query (no N+1).
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = parseOr400(querySchema, {
      search: url.searchParams.get("search") ?? undefined,
      label: url.searchParams.get("label") ?? undefined,
      location: url.searchParams.get("location") ?? undefined,
      minRels: url.searchParams.get("minRels") ?? undefined,
      connected_to: url.searchParams.get("connected_to") ?? undefined,
      connected_label: url.searchParams.get("connected_label") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      dir: url.searchParams.get("dir") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });
    const result = await listEntitiesPaged(q);
    if (result.rows.length > 0) {
      const counts = await getPool().query(
        `SELECT node_id, count(*)::int AS c FROM notes WHERE node_id = ANY($1) GROUP BY node_id`,
        [result.rows.map((r) => r.id)],
      );
      const byId = new Map<string, number>();
      for (const row of counts.rows) byId.set(String((row as { node_id: unknown }).node_id), Number((row as { c: unknown }).c ?? 0));
      for (const r of result.rows) r.notesCount = byId.get(r.id) ?? 0;
    }
    return Response.json(result);
  } catch (err) {
    return toGraphResponse(err);
  }
}
