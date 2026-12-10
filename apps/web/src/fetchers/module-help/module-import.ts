import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// CSV imports into module lists (gauges, failure modes) on the API's shared
// record import: a dry run reports what would change, then one commit.

type GaugeImport =
  (typeof client)["quality"]["workspace"][":workspaceId"]["gauges"]["import"];
export type RecordImportReport = InferResponseType<GaugeImport["$post"], 200>;
export type RecordImportInput = { csv: string; dryRun?: boolean };

async function report(response: Response): Promise<RecordImportReport> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as RecordImportReport;
}

export async function importGauges(
  workspaceId: string,
  input: RecordImportInput,
) {
  return report(
    await client.quality.workspace[":workspaceId"].gauges.import.$post({
      param: { workspaceId },
      json: input,
    }),
  );
}

export async function importFailureModes(
  workspaceId: string,
  input: RecordImportInput,
) {
  return report(
    await client.maintenance.workspace[":workspaceId"][
      "failure-modes"
    ].import.$post({
      param: { workspaceId },
      json: input,
    }),
  );
}
