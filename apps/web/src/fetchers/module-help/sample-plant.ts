import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// "Load a sample plant": example items, BOM, routing, work centers, stock, a
// customer, a supplier, a work order and a machine, removable exactly.

type Api = (typeof client)["workspace"][":workspaceId"]["sample-plant"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.workspace[":workspaceId"]["sample-plant"];

export type SamplePlant = InferResponseType<Api["$get"], 200>;
export type RemovedSamplePlant = InferResponseType<Api["$delete"], 200>;

async function read<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getSamplePlant(workspaceId: string) {
  return read<SamplePlant>(await api().$get({ param: { workspaceId } }));
}

export async function loadSamplePlant(workspaceId: string, locale?: string) {
  return read<SamplePlant>(
    await api().$post({
      param: { workspaceId },
      json: locale ? { locale } : {},
    }),
  );
}

export async function removeSamplePlant(workspaceId: string) {
  return read<RemovedSamplePlant>(
    await api().$delete({ param: { workspaceId } }),
  );
}
