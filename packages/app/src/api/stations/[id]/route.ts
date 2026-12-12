import type { Ctx } from "../../http";
import { editStation, readStation, removeStation, stationEdit } from "../../../server/stations";
import { stationRequest, withBody } from "../guard";

type Context = Ctx<"/stations/[id]">;
export const GET = (req: Request, ctx: Context) =>
  stationRequest(req, "printer", async () => readStation(req, (await ctx.params).id));
export const PUT = (req: Request, ctx: Context) =>
  withBody(req, "admin", stationEdit, async (body) => editStation((await ctx.params).id, body));
export const DELETE = (req: Request, ctx: Context) =>
  stationRequest(req, "admin", async () => removeStation((await ctx.params).id, req.headers.get("if-match")));
