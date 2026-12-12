import { getIdentity } from "../../server/identity";
import { packsView } from "../../server/packs";

/** Sources (with their cached pack listings; tokens never included) and installed packs. */
export async function GET(req: Request) {
  return Response.json(await packsView(getIdentity(req)), { headers: { "cache-control": "no-store" } });
}
