import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The name, address and tax ID the company's documents are printed with.

const api = () => client.workspace[":workspaceId"]["company-profile"];
type Api = ReturnType<typeof api>;

export type CompanyProfile = InferResponseType<Api["$get"], 200>;
export type SaveCompanyProfileInput = InferRequestType<Api["$patch"]>["json"];

async function read(response: Response): Promise<CompanyProfile> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as CompanyProfile;
}

export async function getCompanyProfile(workspaceId: string) {
  return read(await api().$get({ param: { workspaceId } }));
}

export async function saveCompanyProfile(
  workspaceId: string,
  input: SaveCompanyProfileInput,
) {
  return read(await api().$patch({ param: { workspaceId }, json: input }));
}
