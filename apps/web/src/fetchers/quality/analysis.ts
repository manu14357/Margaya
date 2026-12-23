import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What Quality works out from its readings: control charts (SPC) and the
// results a failed calibration puts in doubt. Both only read.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type WsSpc = Api["workspace"][":workspaceId"]["spc"];
type Impact = Api["gauge"][":registerItemId"]["impact"];

export type SpcList = InferResponseType<WsSpc["$get"], 200>;
export type SpcChart = InferResponseType<WsSpc["chart"]["$get"], 200>;
export type SpcAnalysis = NonNullable<SpcChart["analysis"]>;
export type SpcPoint = SpcAnalysis["points"][number];
export type CalibrationImpact = InferResponseType<Impact["$get"], 200>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listSpcCharacteristics(workspaceId: string, q: string) {
  return json<SpcList>(
    await api().workspace[":workspaceId"].spc.$get({
      param: { workspaceId },
      query: q ? { q } : {},
    }),
  );
}

export async function getSpcChart(
  workspaceId: string,
  query: { familyId: string; key: string; lots: number },
) {
  return json<SpcChart>(
    await api().workspace[":workspaceId"].spc.chart.$get({
      param: { workspaceId },
      query: { ...query, lots: String(query.lots) },
    }),
  );
}

export async function getCalibrationImpact(registerItemId: string) {
  return json<CalibrationImpact>(
    await api().gauge[":registerItemId"].impact.$get({
      param: { registerItemId },
    }),
  );
}
