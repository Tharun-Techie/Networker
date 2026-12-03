import { ApiError, toGraphResponse } from "@/lib/api-error";
import { listNodes } from "@/lib/graph";

export const runtime = "nodejs";

/**
 * Read-only entity listing (?label=Person&limit=50, most recent first).
 * Powers index pages and the overview. No writes, no merge logic.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const label = url.searchParams.get("label") ?? undefined;
    const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 200));
    if (label !== undefined && label.trim() === "") throw new ApiError(400, "label must not be blank");
    return Response.json(await listNodes(label, limit));
  } catch (err) {
    return toGraphResponse(err);
  }
}
