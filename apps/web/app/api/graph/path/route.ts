import { ApiError, toGraphResponse } from "@/lib/api-error";
import { shortestPath, strongestPath } from "@/lib/graph";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const mode = url.searchParams.get("mode") ?? "shortest";
    if (mode !== "shortest" && mode !== "strongest") {
      throw new ApiError(400, "mode must be shortest or strongest");
    }
    return Response.json(
      mode === "strongest" ? await strongestPath(from, to) : await shortestPath(from, to),
    );
  } catch (err) {
    return toGraphResponse(err);
  }
}
