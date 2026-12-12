import { createStation, listStations, stationInput } from "../../server/stations";
import { stationRequest, withBody } from "./guard";

export const GET = (req: Request) => stationRequest(req, "admin", listStations);
export const POST = (req: Request) => withBody(req, "admin", stationInput, createStation);
