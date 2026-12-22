import { APP_KEYS, type AppKey } from "@margaya/apps";
import { AiError } from "./errors";
import type { AiFeature } from "./features";
import {
  loadWorkspaceAiPolicy,
  type WorkspaceAiPolicy,
} from "./workspace-settings";

// AI per app: a workspace can switch AI off for one app (Purchasing, People,
// ...) and keep it everywhere else. The gateway checks it for every call, so
// no feature can forget; routes and tools check it earlier to refuse before
// they load anything. The usage ledger records the same app.

/**
 * The app a feature belongs to. A feature that serves several apps
 * (`document_extract`, `drawing_read`, `import_assist`) is left out: its
 * calls name the app they work for in `AiCallInput.app`.
 */
export const AI_FEATURE_APPS: Partial<Record<AiFeature, AppKey>> = {
  planning_assist: "planning",
  sales_assist: "sales",
  purchasing_assist: "purchasing",
  production_assist: "production",
  quality_assist: "quality",
  maintenance_assist: "maintenance",
  service_assist: "service",
  people_assist: "people",
  training_assist: "training",
};

/** The app a call counts for: the one it names, else its feature's. */
export function appOfAiCall(
  feature: AiFeature,
  app?: AppKey | null,
): AppKey | null {
  return app ?? AI_FEATURE_APPS[feature] ?? null;
}

/** Whether the workspace lets AI work with this app's records. */
export function aiOnForApp(
  policy: Pick<WorkspaceAiPolicy, "disabledApps">,
  app: AppKey | null,
): boolean {
  return app === null || !policy.disabledApps.includes(app);
}

/** The apps whose records AI may read here, for tools that span apps. */
export function aiApps(
  policy: Pick<WorkspaceAiPolicy, "disabledApps">,
): AppKey[] {
  return APP_KEYS.filter((app) => aiOnForApp(policy, app));
}

export function assertPolicyAllowsApp(
  policy: Pick<WorkspaceAiPolicy, "disabledApps">,
  app: AppKey | null,
): void {
  if (!aiOnForApp(policy, app)) {
    throw new AiError("AI_DISABLED", "AI is turned off for this app");
  }
}

/** 403 AI_DISABLED when the workspace switched AI off for the app. */
export async function assertAiForApp(
  workspaceId: string,
  app: AppKey,
): Promise<void> {
  assertPolicyAllowsApp(await loadWorkspaceAiPolicy(workspaceId), app);
}
