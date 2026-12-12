import type { z } from "zod";
import { requireRole } from "../../server/identity";
import { parseBody } from "../../server/validate";

export async function stationRequest(req: Request, role: "printer" | "admin", fn: () => Promise<Response>) {
  const response = requireRole(req, role) ?? await fn();
  response.headers.set("cache-control", "private, no-store");
  return response;
}

export function withBody<T>(req: Request, role: "printer" | "admin", schema: z.ZodType<T>, fn: (body: T) => Promise<Response>) {
  return stationRequest(req, role, async () => {
    if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
      return Response.json({ error: "Expected JSON." }, { status: 415 });
    const body = await parseBody(req, schema);
    return body.ok ? fn(body.data) : body.res;
  });
}
