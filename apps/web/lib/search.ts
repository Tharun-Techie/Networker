import neo4j from "neo4j-driver";
import { runRead } from "./neo4j";

/**
 * Search: OpenSearch when available, Neo4j full-text fallback, 503 otherwise.
 * Parity with backend/app/services/search_service.py.
 */
export interface SearchHit {
  id: string;
  label: string;
  name: string;
  score: number;
  /** True when the hit came from the fuzzy fallback (misspelling tolerant). */
  fuzzy?: boolean;
}

const NODE_PROJ = "node {.*, label: head(labels(node))}";

function toHits(
  rows: Array<Record<string, unknown>>,
  fuzzy: boolean,
): SearchHit[] {
  return rows
    .map((r) => {
      const n = (r.node ?? {}) as Record<string, unknown>;
      return {
        id: String(n.id ?? ""),
        label: String(n.label ?? "?"),
        name: String(n.name ?? ""),
        score: Number(r.score ?? 1),
        ...(fuzzy ? { fuzzy: true as const } : {}),
      };
    })
    .filter((h) => h.id && h.name);
}

export async function searchNodes(q: string, limit = 20): Promise<SearchHit[]> {
  const query = (q ?? "").trim();
  if (!query) return [];

  // 1. Try OpenSearch (silently skipped when unconfigured/unreachable).
  try {
    const url = process.env.OPENSEARCH_URL;
    if (url) {
      const { Client } = await import("@opensearch-project/opensearch");
      const client = new Client({ node: url });
      const exists = await client.indices.exists({ index: "nodes" });
      if (exists.statusCode !== 404 && (exists.body === true || exists.statusCode === 200)) {
        const resp = await client.search({
          index: "nodes",
          body: {
            size: limit,
            query: { multi_match: { query, fields: ["name^3", "aliases", "attributes.*"] } },
          },
        });
        const hits = (resp.body?.hits?.hits ?? []) as Array<{
          _id: string;
          _score: number;
          _source: Record<string, unknown>;
        }>;
        if (hits.length > 0) {
          return hits.map((h) => ({
            id: h._id,
            label: String(h._source.type ?? "?"),
            name: String(h._source.name ?? ""),
            score: h._score,
          }));
        }
      }
    }
  } catch {
    // Fall through to Neo4j.
  }

  // 2. Neo4j full-text fallback.
  try {
    let exact: SearchHit[] = [];
    try {
      const fulltext = await runRead(
        "CALL db.index.fulltext.queryNodes('node_names_ft', $q) " +
          `YIELD node, score RETURN ${NODE_PROJ} AS node, ` +
          "score ORDER BY score DESC LIMIT $limit",
        { q: query, limit: neo4j.int(Math.trunc(limit)) },
      );
      exact = toHits(fulltext, false);
    } catch {
      exact = [];
    }
    if (exact.length > 0) return exact;
    // 3. Fuzzy fallback: any-token full-text OR-rule plus a bounded
    // substring scan, for misspellings and partial names.
    const tokens = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length === 0) return [];
    const fuzzyRows = await runRead(
      `MATCH (n) WHERE n.id IS NOT NULL AND ANY(t IN $tokens WHERE ` +
        `toLower(n.name) CONTAINS t OR toLower(coalesce(n.aliases_text, '')) CONTAINS t) ` +
        `RETURN ${NODE_PROJ} AS node, 0.5 AS score LIMIT $limit`,
      { tokens, limit: neo4j.int(Math.trunc(limit)) },
    );
    return toHits(fuzzyRows, true);
  } catch (err) {
    throw new Error(`Search unavailable (no OpenSearch, Neo4j error: ${err instanceof Error ? err.message : String(err)})`);
  }
}
