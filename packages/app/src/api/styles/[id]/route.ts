import type { Ctx } from "../../http";
import { writeDocument } from "../../../server/document-write";
import { parseBody, textStyleSchema } from "../../../server/validate";
import { requireRole } from "../../../server/identity";

/** Save a shared text style (every text using it follows). */
export async function PUT(req: Request, ctx: Ctx<"/styles/[id]">) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, textStyleSchema);
  if (!body.ok) return body.res;
  if (body.data.id !== id) return Response.json({ error: "id mismatch" }, { status: 400 });
  return writeDocument(req, "styles", id, body.data);
}

/** Texts using a deleted style keep their own (copied) values. */
export async function DELETE(req: Request, ctx: Ctx<"/styles/[id]">) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  const { id } = await ctx.params;
  return writeDocument(req, "styles", id);
}
