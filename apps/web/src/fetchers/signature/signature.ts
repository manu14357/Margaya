import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Electronic signatures (/api/signatures): where the workspace asks for
// them, the signatures on a record, and my signature picture.

const ws = () => client.signatures.workspace[":workspaceId"];
const me = () => client.signatures.me.image;

export type SignatureSettings = InferResponseType<
  ReturnType<typeof ws>["settings"]["$get"],
  200
>;
export type SignatureKindSetting = SignatureSettings["kinds"][number];
export type SignatureList = InferResponseType<
  ReturnType<typeof ws>["records"][":recordType"][":recordId"]["$get"],
  200
>;
export type RecordSignature = SignatureList["signatures"][number];
export type SignatureMeaning = RecordSignature["meaning"];
export type SignatureImage = InferResponseType<
  ReturnType<typeof me>["$get"],
  200
>;

/** What a signing step sends with its action. */
export type SignatureInput = {
  password: string;
  meaning: SignatureMeaning;
  comment?: string | null;
};

async function json<T>(promise: Promise<Response>): Promise<T> {
  const response = await promise;
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export const getSignatureSettings = (workspaceId: string) =>
  json<SignatureSettings>(ws().settings.$get({ param: { workspaceId } }));

export const saveSignatureSettings = (workspaceId: string, kinds: string[]) =>
  json<SignatureSettings>(
    ws().settings.$put({ param: { workspaceId }, json: { kinds } }),
  );

export const listRecordSignatures = (
  workspaceId: string,
  recordType: string,
  recordId: string,
) =>
  json<SignatureList>(
    ws().records[":recordType"][":recordId"].$get({
      param: { workspaceId, recordType, recordId },
    }),
  );

export const getMySignatureImage = () => json<SignatureImage>(me().$get());

export async function fetchMySignatureImageFile(): Promise<Blob | null> {
  const response = await me().file.$get();
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.blob();
}

export const uploadMySignatureImage = (input: {
  contentType: "image/png" | "image/jpeg";
  data: string;
}) => json<SignatureImage>(me().$put({ json: input }));

export const deleteMySignatureImage = () =>
  json<SignatureImage>(me().$delete());
