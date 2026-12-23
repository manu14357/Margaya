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

export type WorkspaceRuleDestinations = InferResponseType<
  Rules[":workspaceId"]["destinations"]["$get"],
  200
>;

/** Chats and webhooks a rule can post to; never a URL or secret. */
export async function getWorkspaceRuleDestinations(
  workspaceId: string,
): Promise<WorkspaceRuleDestinations> {
  const response = await client["workspace-automation"][":workspaceId"][
    "destinations"
  ].$get({ param: { workspaceId } });
  if (!response.ok) return fail(response);
  return response.json();
}

export type WorkspaceRuleTestInput = InferRequestType<
  Rules[":workspaceId"]["test"]["$post"]
>["json"];
export type WorkspaceRuleTestRun = InferResponseType<
  Rules[":workspaceId"]["test"]["$post"],
  200
>;

/** A dry run of a rule on one record: nothing is changed or sent. */
export async function testWorkspaceRule(
  workspaceId: string,
  json: WorkspaceRuleTestInput,
): Promise<WorkspaceRuleTestRun> {
  const response = await client["workspace-automation"][":workspaceId"][
    "test"
  ].$post({ param: { workspaceId }, json });
  if (!response.ok) return fail(response);
  return response.json();
}

export type WorkspaceRuleVersionList = InferResponseType<
  Rules[":workspaceId"][":ruleId"]["versions"]["$get"],
  200
>;
export type WorkspaceRuleVersion = WorkspaceRuleVersionList["versions"][number];

/** A rule's earlier saves, newest (the rule as it is now) first. */
export async function getWorkspaceRuleVersions(
  workspaceId: string,
  ruleId: string,
): Promise<WorkspaceRuleVersionList> {
  const response = await client["workspace-automation"][":workspaceId"][
    ":ruleId"
  ].versions.$get({ param: { workspaceId, ruleId } });
  if (!response.ok) return fail(response);
  return response.json();
}

/** Saves an earlier version as the rule now; checked like any save. */
export async function restoreWorkspaceRuleVersion(
  workspaceId: string,
  ruleId: string,
  versionId: string,
): Promise<WorkspaceRule> {
  const response = await client["workspace-automation"][":workspaceId"][
    ":ruleId"
  ].versions[":versionId"].restore.$post({
    param: { workspaceId, ruleId, versionId },
  });
  if (!response.ok) return fail(response);
  return response.json();
}
