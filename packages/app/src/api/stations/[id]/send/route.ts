import type { Ctx } from "../../../http";
import { sendStationJob } from "../../../../server/stations";
import { stationRequest } from "../../guard";

export const POST = (req: Request, ctx: Ctx<"/stations/[id]/send">) =>
  stationRequest(req, "printer", async () => sendStationJob(req, (await ctx.params).id));
