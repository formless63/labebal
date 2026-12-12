import { getIdentity, requireRole } from "../../../../../server/identity";
import type { Ctx } from "../../../../http";
import { refreshSource } from "../../../../../server/packs";

/** Re-read a source's listing (admin). Errors are stored on the source (`lastError`). */
export async function POST(req: Request, ctx: Ctx<"/packs/sources/[id]/refresh">) {
  const denied = requireRole(req, "admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const r = await refreshSource(id, getIdentity(req));
  return r ? Response.json(r) : Response.json({ error: "not found" }, { status: 404 });
}
