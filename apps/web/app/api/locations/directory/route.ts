import { toGraphResponse } from "@/lib/api-error";
import { getLocationDirectory } from "@/lib/graph";

export const runtime = "nodejs";

/**
 * Location directory from stored data only: free-text location attributes,
 * optional stored coordinates, and located_in links. Read-only; nothing is
 * geocoded. Invalid coordinates are reported, never plotted.
 */
export async function GET() {
  try {
    return Response.json(await getLocationDirectory());
  } catch (err) {
    return toGraphResponse(err);
  }
}
