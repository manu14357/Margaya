import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a customer reads and sends from a service link, without signing in.
// The token goes in a header, so no request address ever carries it.

const api = () => client["public-customer"];
type Api = ReturnType<typeof api>;

export type PublicServiceJob = InferResponseType<
  Api["service-job"]["$get"],
  200
>;
export type PublicServiceFile = PublicServiceJob["files"][number];
export type PublicEstimate = InferResponseType<Api["estimate"]["$get"], 200>;
export type PublicEstimateAnswer = InferRequestType<
  Api["estimate"]["answer"]["$post"]
>["json"];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const as = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

async function blob(response: Response): Promise<Blob> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.blob();
}

export const getPublicServiceJob = async (token: string) =>
  json<PublicServiceJob>(
    await api()["service-job"].$get({ header: {} }, as(token)),
  );

export const getPublicServiceFile = async (token: string, fileId: string) =>
  blob(
    await api()["service-job"].files[":fileId"].$get(
      { header: {}, param: { fileId } },
      as(token),
    ),
  );

export const getPublicEstimate = async (token: string) =>
  json<PublicEstimate>(await api().estimate.$get({ header: {} }, as(token)));

export const getPublicEstimatePdf = async (token: string, locale: string) =>
  blob(
    await api().estimate.pdf.$get({ header: {}, query: { locale } }, as(token)),
  );

export const answerPublicEstimate = async (
  token: string,
  answer: PublicEstimateAnswer,
) =>
  json<PublicEstimate>(
    await api().estimate.answer.$post({ header: {}, json: answer }, as(token)),
  );

export type PublicSignature = InferRequestType<
  Api["service-job"]["signature"]["$post"]
>["json"];

export const signPublicServiceJob = async (
  token: string,
  signature: PublicSignature,
) =>
  json<PublicServiceJob>(
    await api()["service-job"].signature.$post(
      { header: {}, json: signature },
      as(token),
    ),
  );
