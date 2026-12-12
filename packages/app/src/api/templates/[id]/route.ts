import type { Ctx } from "../../http";
import { writeDocument } from "../../../server/document-write";
import { parseBody, templateSchema } from "../../../server/validate";
import { renameTemplateField } from "../../../server/rename-field";
import { requireRole } from "../../../server/identity";

/** Save a template (also snapshots it into the version history). */
export async function PUT(req: Request, ctx: Ctx<"/templates/[id]">) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await parseBody(req, templateSchema);
  if (!body.ok) return body.res;
  if (body.data.id !== id) return Response.json({ error: "id mismatch" }, { status: 400 });
  return writeDocument(req, "templates", id, body.data);
}

export async function DELETE(req: Request, ctx: Ctx<"/templates/[id]">) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  const { id } = await ctx.params;
  return writeDocument(req, "templates", id);
}

/** Preview or confirm an atomic field rename. */
export async function PATCH(req: Request, ctx: Ctx<"/templates/[id]">) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  return renameTemplateField(req, (await ctx.params).id);
}
