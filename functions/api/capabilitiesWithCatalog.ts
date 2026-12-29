/**
 * Thin wrapper: adds GET /api/capabilities/catalog before the existing
 * handleCapabilityRequest cascade. Import this from [[path]].ts instead of
 * capabilities.ts so the catalog route is registered without rewriting the
 * large capabilities module.
 */
export * from "./capabilities.ts";
import { handleCapabilityRequest as handleCapabilityRequestInner } from "./capabilities.ts";
import { listCapabilityCategories } from "./capabilityCatalog.ts";
import { handleInternalSkillCapabilityRoutes } from "./internalSkills/http.ts";
import { listInternalSkillViews } from "./internalSkills/service.ts";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function handleCapabilityRequest(
  request: Request,
  pathname: string,
  env: Parameters<typeof handleCapabilityRequestInner>[2],
  ownerId: string,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const internalRoute = await handleInternalSkillCapabilityRoutes(request, pathname, env, ownerId);
  if (internalRoute) return internalRoute;

  if (pathname === "/api/capabilities/catalog" && request.method === "GET") {
    if (typeof ownerId !== "string" || ownerId.trim().length === 0) {
      return json({ code: "UNAUTHORIZED", error: "Verified owner identity is required." }, 401);
    }
    const internalSkills = await listInternalSkillViews(env, env.AGENT_DB, ownerId);
    return json({ categories: listCapabilityCategories(), internalSkills });
  }
  return handleCapabilityRequestInner(request, pathname, env, ownerId, fetchImpl);
}
