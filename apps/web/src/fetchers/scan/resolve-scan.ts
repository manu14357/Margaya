import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Scan lookup: what a scanned code opens. Read-only on the server.

const scan = () => client.workspace[":workspaceId"].scan[":code"];

export type ScanResult = InferResponseType<
  ReturnType<typeof scan>["$get"],
  200
>;
export type ScanMatch = ScanResult["matches"][number];

/** The matches for `code`; an empty list when nothing matches (404). */
export async function resolveScan(
  workspaceId: string,
  code: string,
): Promise<ScanMatch[]> {
  // The typed client puts params into the path as they are; a scanned link
  // carries slashes and query characters, so encode it here.
  const response = await scan().$get({
    param: { workspaceId, code: encodeURIComponent(code) },
  });
  if (response.status === 404) return [];
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return ((await response.json()) as ScanResult).matches;
}
