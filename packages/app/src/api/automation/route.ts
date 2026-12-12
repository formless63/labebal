import { changeAutomation, dashboard } from "../../server/automation";
import { RuleError } from "../../server/automation-inputs";
import { requireRole } from "../../server/identity";
import { parseBody } from "../../server/validate";
import { command } from "../../features/automation/model";

const headers = { "cache-control": "private, no-store" };

export async function GET(req: Request) {
  return requireRole(req, "admin") ?? Response.json(await dashboard(), { headers });
}

export async function POST(req: Request) {
  const denied = requireRole(req, "admin");
  if (denied) return denied;
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return Response.json({ error: "Expected JSON." }, { status: 415 });
  const input = await parseBody(req, command);
  if (!input.ok) return input.res;
  try {
    return Response.json(await changeAutomation(input.data), { headers });
  } catch (error) {
    if (error instanceof RuleError) return Response.json({ error: error.message }, { status: 409, headers });
    throw error;
  }
}
