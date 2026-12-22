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
export type ScanGs1 = NonNullable<ScanResult["gs1"]>;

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

/**
 * What a GS1 code carries (GTIN, batch, expiry, serial, SSCC) with the
 * item, batch and handling unit it names; null for any other code.
 */
export async function readGs1(
  workspaceId: string,
  code: string,
): Promise<ScanGs1 | null> {
  const response = await scan().$get({
    param: { workspaceId, code: encodeURIComponent(code) },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return ((await response.json()) as ScanResult).gs1 ?? null;
}
