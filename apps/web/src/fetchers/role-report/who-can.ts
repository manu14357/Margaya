import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

type WhoCanApi =
  (typeof client)["workspace"][":workspaceId"]["roles"]["who-can"];

export type WhoCanReport = InferResponseType<WhoCanApi["$get"], 200>;

/** Who holds one permission (`resource:action`) through their workspace role. */
export async function getWhoCanReport(
  workspaceId: string,
  permission: string,
): Promise<WhoCanReport> {
  const response = await client.workspace[":workspaceId"].roles["who-can"].$get(
    { param: { workspaceId }, query: { permission } },
  );
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as WhoCanReport;
}
