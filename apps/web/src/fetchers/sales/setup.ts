import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/customers/customers";

// What the whole Sales app shares: its settings, reasons and rules.

const api = () => client.sales[":workspaceId"];
type Api = ReturnType<typeof api>;

export type SalesSettings = InferResponseType<Api["settings"]["$get"], 200>;
export type UpdateSalesSettingsInput = InferRequestType<
  Api["settings"]["$patch"]
>["json"];
type Reasons = InferResponseType<Api["reasons"]["$get"], 200>;
export type SalesReason = Reasons["reasons"][number];
export type UpdateSalesReasonInput = InferRequestType<
  Api["reasons"][":reasonId"]["$patch"]
>["json"];
type Rules = InferResponseType<Api["rules"]["$get"], 200>;
export type SalesRule = Rules["rules"][number];
export type SalesRuleInput = InferRequestType<Api["rules"]["$post"]>["json"];
export type UpdateSalesRuleInput = InferRequestType<
  Api["rules"][":ruleId"]["$patch"]
>["json"];

export async function getSalesSettings(workspaceId: string) {
  return json<SalesSettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateSalesSettings(
  workspaceId: string,
  input: UpdateSalesSettingsInput,
) {
  return json<SalesSettings>(
    await api().settings.$patch({ param: { workspaceId }, json: input }),
  );
}

export async function listReasons(workspaceId: string) {
  return json<Reasons>(await api().reasons.$get({ param: { workspaceId } }));
}

export async function createReason(
  workspaceId: string,
  input: { kind: SalesReason["kind"]; name: string },
) {
  return json<Reasons>(
    await api().reasons.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateReason(
  workspaceId: string,
  reasonId: string,
  input: UpdateSalesReasonInput,
) {
  return json<Reasons>(
    await api().reasons[":reasonId"].$patch({
      param: { workspaceId, reasonId },
      json: input,
    }),
  );
}

export async function deleteReason(workspaceId: string, reasonId: string) {
  return json<Reasons>(
    await api().reasons[":reasonId"].$delete({
      param: { workspaceId, reasonId },
    }),
  );
}

export async function listRules(workspaceId: string) {
  return json<Rules>(await api().rules.$get({ param: { workspaceId } }));
}

export async function createRule(workspaceId: string, input: SalesRuleInput) {
  return json<Rules>(
    await api().rules.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateRule(
  workspaceId: string,
  ruleId: string,
  input: UpdateSalesRuleInput,
) {
  return json<Rules>(
    await api().rules[":ruleId"].$patch({
      param: { workspaceId, ruleId },
      json: input,
    }),
  );
}

export async function deleteRule(workspaceId: string, ruleId: string) {
  return json<Rules>(
    await api().rules[":ruleId"].$delete({ param: { workspaceId, ruleId } }),
  );
}
