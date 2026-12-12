import type { Ctx } from "../../../http";
import { finishTap, stationFinish } from "../../../../server/stations";
import { withBody } from "../../guard";

export const POST = (req: Request, ctx: Ctx<"/stations/[id]/finish">) =>
  withBody(req, "printer", stationFinish, async (body) => finishTap(req, (await ctx.params).id, body));
