import type { Ctx } from "../../../http";
import { claimTap, stationTap } from "../../../../server/stations";
import { withBody } from "../../guard";

export const POST = (req: Request, ctx: Ctx<"/stations/[id]/tap">) =>
  withBody(req, "printer", stationTap, async (body) => claimTap(req, (await ctx.params).id, body));
