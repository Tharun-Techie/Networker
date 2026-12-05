import { toGraphResponse } from "@/lib/api-error";
import { cleanEdge, cleanNode } from "@/lib/graph";
import { runRead } from "@/lib/neo4j";
import { z } from "zod";
import { parseOr400 } from "@/lib/validation";

export const runtime = "nodejs";

const MAX_IDS = 12;

const subgraphSchema = z.object({
  ids: z.array(z.string().min(1).max(128)).min(1).max(MAX_IDS),
});

/**
 * Bounded induced subgraph: nodes and relationships whose endpoints are all
 * inside the requested id set. Read-only; powers the matrix without ever
 * scanning the whole database.
 */
export async function POST(req: Request) {
  try {
    const { ids } = parseOr400(subgraphSchema, await req.json());
    const uniq = [...new Set(ids)];
    const rows = await runRead(
      `MATCH (a)-[r]->(b) WHERE a.id IN $ids AND b.id IN $ids
       RETURN a {.*, label: head(labels(a))} AS a,
              r {.*, rel_type: type(r), from_id: startNode(r).id, to_id: endNode(r).id} AS r,
              b {.*, label: head(labels(b))} AS b`,
      { ids: uniq },
    );
    const nodes = new Map<string, ReturnType<typeof cleanNode>>();
    const edges = new Map<string, ReturnType<typeof cleanEdge>>();
    for (const row of rows) {
      for (const key of ["a", "b"] as const) {
        const n = cleanNode(row[key]);
        if (n.id) nodes.set(n.id, n);
      }
      const e = cleanEdge(row.r);
      if (e.id) edges.set(e.id, e);
    }
    // Include isolated selected nodes (no in-set edges) so rows never vanish.
    const have = new Set(nodes.keys());
    const missing = uniq.filter((id) => !have.has(id));
    if (missing.length > 0) {
      const solo = await runRead(
        `MATCH (n) WHERE n.id IN $ids RETURN n {.*, label: head(labels(n))} AS n`,
        { ids: missing },
      );
      for (const row of solo) {
        const n = cleanNode(row.n);
        if (n.id) nodes.set(n.id, n);
      }
    }
    return Response.json({ nodes: [...nodes.values()], edges: [...edges.values()] });
  } catch (err) {
    return toGraphResponse(err);
  }
}
