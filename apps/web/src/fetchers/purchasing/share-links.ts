import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Links that open one supplier quote or purchase order without signing in.

const api = () => client.workspace[":workspaceId"]["share-links"];
type Api = ReturnType<typeof api>;

export type ShareLinkList = InferResponseType<Api["$get"], 200>;
export type ShareLink = ShareLinkList["links"][number];
export type CreateShareLinkInput = InferRequestType<Api["$post"]>["json"];
export type CreatedShareLink = InferResponseType<Api["$post"], 201>;
export type SharedRecord = Pick<
  CreateShareLinkInput,
  "recordType" | "recordId"
>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listShareLinks(
  workspaceId: string,
  record: SharedRecord,
) {
  return json<ShareLinkList>(
    await api().$get({ param: { workspaceId }, query: record }),
  );
}

export async function createShareLink(
  workspaceId: string,
  input: CreateShareLinkInput,
) {
  return json<CreatedShareLink>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function revokeShareLink(workspaceId: string, linkId: string) {
  return json<{ revoked: boolean }>(
    await api()[":linkId"].$delete({ param: { workspaceId, linkId } }),
  );
}
