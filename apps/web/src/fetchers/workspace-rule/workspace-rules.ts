import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Workspace automation rules (Settings → Workspace → Automation): list,
// create, update or toggle, delete, and the run history.

type Rules = (typeof client)["workspace-automation"];

export type WorkspaceRuleList = InferResponseType<
  Rules[":workspaceId"]["$get"],
  200
>;
export type WorkspaceRule = WorkspaceRuleList["rules"][number];
export type WorkspaceRuleInput = InferRequestType<
  Rules[":workspaceId"]["$post"]
>["json"];
export type WorkspaceRulePatch = InferRequestType<
  Rules[":workspaceId"][":ruleId"]["$patch"]
>["json"];
export type WorkspaceRuleRunList = InferResponseType<
  Rules[":workspaceId"]["runs"]["$get"],
  200
>;
export type WorkspaceRuleRun = WorkspaceRuleRunList["runs"][number];
export type WorkspaceRuleTrigger = WorkspaceRule["trigger"];
export type WorkspaceRuleAction = WorkspaceRule["actions"][number];
/** A canvas rule's steps. */
export type WorkspaceRuleFlow = NonNullable<WorkspaceRule["flow"]>;
export type WorkspaceRuleStep = WorkspaceRuleFlow["nodes"][number];
export type WorkspaceRuleCondition = Extract<
  WorkspaceRuleStep,
  { kind: "condition" }
>["condition"];
export type AutomationTemplateList = InferResponseType<
  Rules[":workspaceId"]["templates"]["$get"],
  200
>;
export type AutomationTemplate = AutomationTemplateList["templates"][number];
export type SwitchOnTemplateInput = InferRequestType<
  Rules[":workspaceId"]["templates"][":templateKey"]["$post"]
>["json"];

async function fail(response: Response): Promise<never> {
  throw new HttpError(response.status, await response.text());
}

export async function getWorkspaceRules(
  workspaceId: string,
): Promise<WorkspaceRuleList> {
  const response = await client["workspace-automation"][":workspaceId"].$get({
    param: { workspaceId },
  });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function getWorkspaceRuleRuns(
  workspaceId: string,
): Promise<WorkspaceRuleRunList> {
  const response = await client["workspace-automation"][
    ":workspaceId"
  ].runs.$get({ param: { workspaceId }, query: { limit: "50" } });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function createWorkspaceRule(
  workspaceId: string,
  json: WorkspaceRuleInput,
): Promise<WorkspaceRule> {
  const response = await client["workspace-automation"][":workspaceId"].$post({
    param: { workspaceId },
    json,
  });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function updateWorkspaceRule(
  workspaceId: string,
  ruleId: string,
  json: WorkspaceRulePatch,
): Promise<WorkspaceRule> {
  const response = await client["workspace-automation"][":workspaceId"][
    ":ruleId"
  ].$patch({ param: { workspaceId, ruleId }, json });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function deleteWorkspaceRule(workspaceId: string, ruleId: string) {
  const response = await client["workspace-automation"][":workspaceId"][
    ":ruleId"
  ].$delete({ param: { workspaceId, ruleId } });
  if (!response.ok) return fail(response);
  return response.json();
}

/** Runs a failed run's rule again for its record; answers the new run. */
export async function retryWorkspaceRuleRun(
  workspaceId: string,
  runId: string,
): Promise<WorkspaceRuleRun> {
  const response = await client["workspace-automation"][":workspaceId"].runs[
    ":runId"
  ].retry.$post({ param: { workspaceId, runId } });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function getAutomationTemplates(
  workspaceId: string,
): Promise<AutomationTemplateList> {
  const response = await client["workspace-automation"][
    ":workspaceId"
  ].templates.$get({ param: { workspaceId } });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function switchOnAutomationTemplate(
  workspaceId: string,
  templateKey: string,
  json: SwitchOnTemplateInput,
): Promise<WorkspaceRule> {
  const response = await client["workspace-automation"][
    ":workspaceId"
  ].templates[":templateKey"].$post({
    param: { workspaceId, templateKey },
    json,
  });
  if (!response.ok) return fail(response);
  return response.json();
}
