import { getLibrary, saveLabelBatch } from "../../server/library";
import { getIdentity, requireRole } from "../../server/identity";
import { labelBatch } from "../../features/library/batch";
import { parseBody } from "../../server/validate";

/** Whole library: templates + labels. Also serves as the JSON export. */
export async function GET() {
  return Response.json(await getLibrary());
}

/** Spreadsheet edits are one conditional write, including any selected copies. */
export async function PATCH(req: Request) {
  const denied = requireRole(req, "editor");
  if (denied) return denied;
  const body = await parseBody(req, labelBatch);
  if (!body.ok) return body.res;
  const me = getIdentity(req);
  if (body.data.operator !== (me.signedIn ? me.user : null))
    return Response.json({ error: "Operator changed. Reopen the grid." }, { status: 409 });
  return saveLabelBatch(body.data.rows);
}
