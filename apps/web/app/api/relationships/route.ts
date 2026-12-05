import { toGraphResponse } from "@/lib/api-error";
import { listRelationshipsPaged } from "@/lib/graph";
import { getPool } from "@/lib/pg";
import { z } from "zod";
import { parseOr400 } from "@/lib/validation";

export const runtime = "nodejs";

const querySchema = z.object({
  search: z.string().max(200).optional(),
  rel: z.string().max(64).optional(),
  confidence: z.enum(["verified", "inferred", "unconfirmed"]).optional(),
  endpoint: z.string().max(128).optional(),
  endpointDir: z.enum(["out", "in"]).optional(),
  dateFrom: z.string().max(10).optional(),
  dateTo: z.string().max(10).optional(),
  onlyDated: z.enum(["true", "false"]).optional(),
  sort: z.string().max(60).regex(/^[a-z,]+$/).optional(),
  dir: z.string().max(60).regex(/^[a-z,]+$/).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Server-side relationship listing with search, filters, stable sort and
 * pagination. Evidence references resolve in one batched query (no N+1):
 * evidenceCount counts linked evidence documents.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = parseOr400(querySchema, {
      search: url.searchParams.get("search") ?? undefined,
      rel: url.searchParams.get("rel") ?? undefined,
      confidence: url.searchParams.get("confidence") ?? undefined,
      endpoint: url.searchParams.get("endpoint") ?? undefined,
      dateFrom: url.searchParams.get("dateFrom") ?? undefined,
      dateTo: url.searchParams.get("dateTo") ?? undefined,
      onlyDated: url.searchParams.get("onlyDated") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      dir: url.searchParams.get("dir") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });
    const result = await listRelationshipsPaged({
      ...q,
      onlyDated: q.onlyDated === "true" ? true : q.onlyDated === "false" ? false : undefined,
    });
    if (result.rows.length > 0) {
      const sources = [...new Set(result.rows.map((r) => r.source))].filter((s) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
      );
      const found =
        sources.length > 0
          ? await getPool().query(`SELECT id FROM evidence_documents WHERE id = ANY($1)`, [sources])
          : { rows: [] as Array<{ id: unknown }> };
      const have = new Set((found.rows as Array<{ id: unknown }>).map((r) => String(r.id)));
      for (const r of result.rows) r.evidenceCount = have.has(r.source) ? 1 : 0;
    }
    return Response.json(result);
  } catch (err) {
    return toGraphResponse(err);
  }
}
