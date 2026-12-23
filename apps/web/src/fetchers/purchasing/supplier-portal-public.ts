import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// What a signed-in supplier contact reads and sends. The portal keeps its
// own sign-in, apart from workspace accounts: the token sign-in gives back
// lives in this browser's storage and goes in a header, never in an address.
// Any 401 forgets it, so the next screen is the sign-in form.

const api = () => client["public-supplier"].portal;
type Api = ReturnType<typeof api>;

export type PortalSignIn = InferRequestType<Api["sign-in"]["$post"]>["json"];
export type PortalSignInResult = InferResponseType<
  Api["sign-in"]["$post"],
  200
>;
export type PortalInviteDetails = InferResponseType<Api["invite"]["$get"], 200>;
export type PortalHome = InferResponseType<Api["me"]["$get"], 200>;
export type PortalOrderRow = InferResponseType<
  Api["orders"]["$get"],
  200
>["orders"][number];
export type PortalQuoteRow = InferResponseType<
  Api["quotes"]["$get"],
  200
>["quotes"][number];
export type PortalDocument = InferResponseType<
  Api["documents"]["$get"],
  200
>["documents"][number];
export type PortalCorrectiveAction = InferResponseType<
  Api["corrective-actions"]["$get"],
  200
>["correctiveActions"][number];

const STORE_KEY = "margaya:supplier-portal:session";
const SIGNED_OUT = "margaya:supplier-portal:signed-out";
/** The token when this browser refuses storage: it lasts this page. */
let memory: string | null = null;

export function portalToken(): string | null {
  try {
    return window.localStorage.getItem(STORE_KEY) ?? memory;
  } catch {
    return memory;
  }
}

function keepToken(token: string) {
  try {
    window.localStorage.setItem(STORE_KEY, token);
    memory = null;
  } catch {
    memory = token;
  }
}

export function forgetPortalToken() {
  memory = null;
  try {
    window.localStorage.removeItem(STORE_KEY);
  } catch {}
  window.dispatchEvent(new Event(SIGNED_OUT));
}

/** Calls back when the session ends, here or in another tab. */
export function onPortalSignedOut(callback: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === STORE_KEY && !event.newValue) callback();
  };
  window.addEventListener(SIGNED_OUT, callback);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(SIGNED_OUT, callback);
    window.removeEventListener("storage", storage);
  };
}

const token = () => portalToken() ?? "";

// Through `init`, as plain headers: the shared client drops what is passed as
// the typed `header` argument.
const session = () => ({
  init: { headers: { "x-supplier-session": token() } },
});
const invite = (inviteToken: string) => ({
  init: { headers: { "x-portal-invite": inviteToken } },
});

async function read(response: Response): Promise<Response> {
  if (response.ok) return response;
  if (response.status === 401) forgetPortalToken();
  let message = response.statusText;
  try {
    const body = (await response.json()) as { message?: string };
    message = body.message ?? message;
  } catch {}
  throw new HttpError(response.status, message);
}

async function json<T>(response: Response): Promise<T> {
  return (await (await read(response)).json()) as T;
}

export async function signInToPortal(input: PortalSignIn) {
  const result = await json<PortalSignInResult>(
    await api()["sign-in"].$post({ json: input }),
  );
  if (result.session) keepToken(result.session.token);
  return result;
}

export const getPortalInvite = async (inviteToken: string) =>
  json<PortalInviteDetails>(
    await api().invite.$get({ header: {} }, invite(inviteToken)),
  );

export async function acceptPortalInvite(
  inviteToken: string,
  password: string,
) {
  const result = await json<{ token: string; expiresAt: string }>(
    await api().invite.accept.$post(
      { header: {}, json: { password } },
      invite(inviteToken),
    ),
  );
  keepToken(result.token);
  return result;
}

export async function signOutOfPortal() {
  try {
    await api()["sign-out"].$post({ header: {} }, session());
  } finally {
    forgetPortalToken();
  }
}

export const getPortalHome = async () =>
  json<PortalHome>(await api().me.$get({ header: {} }, session()));

export const listPortalOrders = async () =>
  (
    await json<{ orders: PortalOrderRow[] }>(
      await api().orders.$get({ header: {} }, session()),
    )
  ).orders;

export const listPortalQuotes = async () =>
  (
    await json<{ quotes: PortalQuoteRow[] }>(
      await api().quotes.$get({ header: {} }, session()),
    )
  ).quotes;

export const listPortalDocuments = async () =>
  (
    await json<{ documents: PortalDocument[] }>(
      await api().documents.$get({ header: {} }, session()),
    )
  ).documents;

export const listPortalCorrectiveActions = async () =>
  (
    await json<{ correctiveActions: PortalCorrectiveAction[] }>(
      await api()["corrective-actions"].$get({ header: {} }, session()),
    )
  ).correctiveActions;

type OrderApi = Api["orders"][":orderId"];
type QuoteApi = Api["quotes"][":quoteId"];
export type PortalOrder = InferResponseType<OrderApi["$get"], 200>;
export type PortalQuote = InferResponseType<QuoteApi["$get"], 200>;
type OrderConfirmation = InferRequestType<OrderApi["confirm"]["$post"]>["json"];
type QuoteAnswer = InferRequestType<QuoteApi["$post"]>["json"];

export const getPortalOrder = async (orderId: string) =>
  json<PortalOrder>(
    await api().orders[":orderId"].$get(
      { header: {}, param: { orderId } },
      session(),
    ),
  );

export const confirmPortalOrder = async (
  orderId: string,
  confirmation: OrderConfirmation,
) =>
  json<PortalOrder>(
    await api().orders[":orderId"].confirm.$post(
      { header: {}, param: { orderId }, json: confirmation },
      session(),
    ),
  );

export const getPortalQuote = async (quoteId: string) =>
  json<PortalQuote>(
    await api().quotes[":quoteId"].$get(
      { header: {}, param: { quoteId } },
      session(),
    ),
  );

export const answerPortalQuote = async (quoteId: string, answer: QuoteAnswer) =>
  json<PortalQuote>(
    await api().quotes[":quoteId"].$post(
      { header: {}, param: { quoteId }, json: answer },
      session(),
    ),
  );

export const declinePortalQuote = async (
  quoteId: string,
  input: { name: string; reason: string | null },
) =>
  json<PortalQuote>(
    await api().quotes[":quoteId"].decline.$post(
      { header: {}, param: { quoteId }, json: input },
      session(),
    ),
  );

/** The PDF as a file: the session header can't ride on a plain link. */
export async function getPortalPdf(
  document: Pick<PortalDocument, "kind" | "recordId">,
  locale: string,
): Promise<Blob> {
  const query = { locale };
  const response =
    document.kind === "purchase_order"
      ? await api().orders[":orderId"].pdf.$get(
          { header: {}, param: { orderId: document.recordId }, query },
          session(),
        )
      : await api().quotes[":quoteId"].pdf.$get(
          { header: {}, param: { quoteId: document.recordId }, query },
          session(),
        );
  return (await read(response)).blob();
}

export const portalPdfName = (
  document: Pick<PortalDocument, "number" | "revision">,
) =>
  `${document.number}${document.revision ? `-${document.revision}` : ""}.pdf`;
