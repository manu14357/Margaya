import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The workspace's gauge types (gauge:read to list, workspace:manage_settings
// to change).

type Api = (typeof client)["quality"];
const api = (): Api => client.quality;
type Types = Api["workspace"][":workspaceId"]["gauge-types"];

export type GaugeTypeList = InferResponseType<Types["$get"], 200>;
export type GaugeType = GaugeTypeList["types"][number];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listGaugeTypes(
  workspaceId: string,
  includeArchived: boolean,
) {
  return json<GaugeTypeList>(
    await api().workspace[":workspaceId"]["gauge-types"].$get({
      param: { workspaceId },
      query: includeArchived ? { includeArchived: "true" } : {},
    }),
  );
}

export async function createGaugeType(workspaceId: string, name: string) {
  return json<GaugeType>(
    await api().workspace[":workspaceId"]["gauge-types"].$post({
      param: { workspaceId },
      json: { name },
    }),
  );
}

export async function updateGaugeType(
  typeId: string,
  body: { name?: string; archived?: boolean },
) {
  return json<GaugeType>(
    await api()["gauge-type"][":typeId"].$patch({
      param: { typeId },
      json: body,
    }),
  );
}
