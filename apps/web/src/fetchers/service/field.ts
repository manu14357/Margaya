import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";
import { HttpError } from "@/lib/http-error";

// The field side of Service: the customer's signature on a job, time logged
// after the fact, each technician's van, return limits, and what a return
// makes in Sales. Every route answers 403 APP_DISABLED while the Service app
// is off.

const root = () => client.service[":workspaceId"];
type Root = ReturnType<typeof root>;
type Job = Root["jobs"][":jobId"];
type Limits = Root["return-limits"];
type Return = Root["returns"][":returnId"];

export type SignJobInput = InferRequestType<Job["signature"]["$put"]>["json"];
export type JobSignature = InferResponseType<Job["signature"]["$put"], 200>;
export type LogTimeInput = InferRequestType<Job["time"]["$post"]>["json"];
export type VanList = InferResponseType<Root["vans"]["$get"], 200>;
export type ServiceVan = VanList["vans"][number];
export type SetVanInput = InferRequestType<
  Root["vans"][":userId"]["$put"]
>["json"];
export type ReturnLimitList = InferResponseType<Limits["$get"], 200>;
export type ReturnLimit = ReturnLimitList["limits"][number];
export type ReturnLimitInput = InferRequestType<Limits["$post"]>["json"];
export type MadeDocument = InferResponseType<
  Return["credit-note"]["$post"],
  200
>;
type JobRef = { workspaceId: string; jobId: string };

export async function signJob(
  param: JobRef,
  input: SignJobInput,
  idempotencyKey?: string,
) {
  return json<JobSignature>(
    await root().jobs[":jobId"].signature.$put({
      param,
      json: { ...input, ...(idempotencyKey ? { idempotencyKey } : {}) },
    }),
  );
}

export async function removeJobSignature(param: JobRef) {
  const response = await root().jobs[":jobId"].signature.$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

/** The drawing, as a data URL: cached without anything to revoke. */
export async function jobSignatureImage(param: JobRef) {
  const url = root().jobs[":jobId"].signature.$url({ param });
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function logJobTime(
  param: JobRef,
  input: LogTimeInput,
  idempotencyKey?: string,
) {
  return json<{ seconds: number }>(
    await root().jobs[":jobId"].time.$post(
      { param, json: input },
      idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {},
    ),
  );
}

export async function listVans(workspaceId: string) {
  return json<VanList>(await root().vans.$get({ param: { workspaceId } }));
}

export async function setVan(
  param: { workspaceId: string; userId: string },
  input: SetVanInput,
) {
  return json<VanList>(
    await root().vans[":userId"].$put({ param, json: input }),
  );
}

export async function removeVan(param: {
  workspaceId: string;
  userId: string;
}) {
  return json<VanList>(await root().vans[":userId"].$delete({ param }));
}

export async function listReturnLimits(workspaceId: string) {
  return json<ReturnLimitList>(
    await root()["return-limits"].$get({ param: { workspaceId } }),
  );
}

export async function createReturnLimit(
  workspaceId: string,
  input: ReturnLimitInput,
) {
  return json<ReturnLimitList>(
    await root()["return-limits"].$post({
      param: { workspaceId },
      json: input,
    }),
  );
}

export async function updateReturnLimit(
  param: { workspaceId: string; limitId: string },
  input: ReturnLimitInput,
) {
  return json<ReturnLimitList>(
    await root()["return-limits"][":limitId"].$patch({ param, json: input }),
  );
}

export async function deleteReturnLimit(param: {
  workspaceId: string;
  limitId: string;
}) {
  return json<ReturnLimitList>(
    await root()["return-limits"][":limitId"].$delete({ param }),
  );
}

export async function makeReturnDocument(
  param: { workspaceId: string; returnId: string },
  kind: "credit-note" | "replacement-order",
) {
  const key = `return-${kind}-${crypto.randomUUID()}`;
  return json<MadeDocument>(
    await root().returns[":returnId"][kind].$post({
      param,
      json: { idempotencyKey: key },
    }),
  );
}
