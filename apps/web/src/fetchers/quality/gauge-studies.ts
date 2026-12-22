import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Gauge R&R studies on a gauge (gauge:read to see, gauge:update to change).

type Api = (typeof client)["quality"];
const api = (): Api => client.quality;
type Studies = Api["gauge"][":registerItemId"]["studies"];
type Study = Studies[":studyId"];

export type GaugeStudyList = InferResponseType<Studies["$get"], 200>;
export type GaugeStudySummary = GaugeStudyList["studies"][number];
export type GaugeStudy = InferResponseType<Study["$get"], 200>;
export type GaugeStudyResults = NonNullable<GaugeStudy["results"]>;
export type GaugeStudyMethod = GaugeStudy["method"];
export type GaugeStudyVerdict = NonNullable<GaugeStudy["verdict"]>;
export type CreateGaugeStudyInput = InferRequestType<Studies["$post"]>["json"];
export type UpdateGaugeStudyInput = InferRequestType<Study["$patch"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listGaugeStudies(registerItemId: string) {
  return json<GaugeStudyList>(
    await api().gauge[":registerItemId"].studies.$get({
      param: { registerItemId },
    }),
  );
}

export async function getGaugeStudy(registerItemId: string, studyId: string) {
  return json<GaugeStudy>(
    await api().gauge[":registerItemId"].studies[":studyId"].$get({
      param: { registerItemId, studyId },
    }),
  );
}

export async function createGaugeStudy(
  registerItemId: string,
  body: CreateGaugeStudyInput,
) {
  return json<GaugeStudy>(
    await api().gauge[":registerItemId"].studies.$post({
      param: { registerItemId },
      json: body,
    }),
  );
}

export async function updateGaugeStudy(
  registerItemId: string,
  studyId: string,
  body: UpdateGaugeStudyInput,
) {
  return json<GaugeStudy>(
    await api().gauge[":registerItemId"].studies[":studyId"].$patch({
      param: { registerItemId, studyId },
      json: body,
    }),
  );
}

export async function deleteGaugeStudy(
  registerItemId: string,
  studyId: string,
) {
  return json<{ id: string }>(
    await api().gauge[":registerItemId"].studies[":studyId"].$delete({
      param: { registerItemId, studyId },
    }),
  );
}
