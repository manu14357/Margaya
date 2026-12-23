import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { json } from "./suppliers";

// Supplier portal accounts as the workspace manages them, and the portal
// switch. An invite's address comes back once, in the answer that made it.

const portal = () => client.purchasing[":workspaceId"]["supplier-portal"];
const accounts = () =>
  client.purchasing[":workspaceId"].suppliers[":supplierId"]["portal-accounts"];
const account = () => portal().accounts[":accountId"];

export type SupplierPortalSettings = InferResponseType<
  ReturnType<typeof portal>["settings"]["$get"],
  200
>;
export type PortalAccountList = InferResponseType<
  ReturnType<typeof accounts>["$get"],
  200
>;
export type PortalAccount = PortalAccountList["accounts"][number];
export type PortalInvite = InferResponseType<
  ReturnType<typeof accounts>["$post"],
  200
>;

export async function getSupplierPortalSettings(workspaceId: string) {
  return json<SupplierPortalSettings>(
    await portal().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateSupplierPortalSettings(
  workspaceId: string,
  input: { enabled: boolean },
) {
  return json<SupplierPortalSettings>(
    await portal().settings.$patch({ param: { workspaceId }, json: input }),
  );
}

export async function listPortalAccounts(
  workspaceId: string,
  supplierId: string,
) {
  return json<PortalAccountList>(
    await accounts().$get({ param: { workspaceId, supplierId } }),
  );
}

export async function invitePortalContact(
  workspaceId: string,
  supplierId: string,
  contactId: string,
) {
  return json<PortalInvite>(
    await accounts().$post({
      param: { workspaceId, supplierId },
      json: { contactId },
    }),
  );
}

export async function resendPortalInvite(
  workspaceId: string,
  accountId: string,
) {
  return json<PortalInvite>(
    await account().invite.$post({
      param: { workspaceId, accountId },
      json: {},
    }),
  );
}

export type PortalAccountAction = "disable" | "enable" | "sign-out";

export async function changePortalAccount(
  workspaceId: string,
  accountId: string,
  action: PortalAccountAction,
) {
  const param = { param: { workspaceId, accountId } };
  const response =
    action === "disable"
      ? await account().disable.$post(param)
      : action === "enable"
        ? await account().enable.$post(param)
        : await account()["sign-out"].$post(param);
  return json<PortalAccount>(response);
}
