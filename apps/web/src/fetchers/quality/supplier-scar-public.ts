import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a supplier reads and sends through a SCAR link. The link's token
// goes in a header, never in an address or a body.

const api = () => client["public-supplier"].scar;
type Api = ReturnType<typeof api>;

export type PublicScar = InferResponseType<Api["$get"], 200>;
export type PublicScarAnswer = InferRequestType<Api["answer"]["$post"]>["json"];

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const withToken = (token: string) => ({
  init: { headers: { "x-share-token": token } },
});

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getPublicScar(token: string) {
  return json<PublicScar>(await api().$get({ header: {} }, withToken(token)));
}

export async function answerPublicScar(token: string, body: PublicScarAnswer) {
  return json<PublicScar>(
    await api().answer.$post({ header: {}, json: body }, withToken(token)),
  );
}
