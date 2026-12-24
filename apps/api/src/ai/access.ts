import type { AppKey } from "@margaya/apps";
import type { Context, Next } from "hono";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { assertPolicyAllowsApp } from "./apps";
import { resolveAiScopeFor } from "./context";
import { AiError } from "./errors";
import {
  type AiInstanceConfig,
  getAiInstanceConfig,
  hasLocalEndpoint,
  webSearchConfigured,
} from "./instance-config";
import { routeAiCall } from "./router";
import { resolveSpeechDestination, speechRefusal } from "./speech-endpoint";
import {
  DEFAULT_WORKSPACE_AI_POLICY,
  loadWorkspaceAi,
} from "./workspace-settings";

// Who may use AI where. These switches must all be on: the instance
// (ai.enabled), the workspace (workspace_ai_setting.enabled), the app
// (workspace_ai_setting.disabled_apps, for features of an app), the project
// (project.ai_enabled, for project-scoped features) and the caller's
// permission (ai:use; ai:manage for settings and usage).

/** ai:use; place after `workspaceAccess`. */
export const requireAiUse = requireWorkspacePermission({ ai: ["use"] });

/** ai:manage; place after `workspaceAccess`. */
export const requireAiManage = requireWorkspacePermission({ ai: ["manage"] });

/** 403 AI_DISABLED unless AI is on for the instance, workspace and app. */
export async function assertAiEnabled(
  workspaceId: string,
  app: AppKey | null = null,
): Promise<void> {
  if (!getAiInstanceConfig().enabled) {
    throw new AiError("AI_DISABLED", "AI is turned off on this server");
  }
  const { policy } = await loadWorkspaceAi(workspaceId);
  if (!policy.enabled) {
    throw new AiError("AI_DISABLED", "AI is turned off for this workspace");
  }
  assertPolicyAllowsApp(policy, app);
}

/**
 * Route middleware for AI features: AI on for the instance, the workspace
 * and, when given, the app. Place after `workspaceAccess` and `requireAiUse`.
 */
export function requireAiEnabled(app: AppKey | null = null) {
  return async (c: Context, next: Next) => {
    await assertAiEnabled(c.get("workspaceId") as string, app);
    return next();
  };
}

/** Whether some route can carry ordinary (private) workspace data. */
export function instanceAiConfigured(config: AiInstanceConfig): boolean {
  if (config.localOnly) return hasLocalEndpoint(config);
  const route = routeAiCall({
    instance: config,
    workspace: { ...DEFAULT_WORKSPACE_AI_POLICY, enabled: true },
    workspaceApiKey: null,
    dataTier: "private",
    tier: "balanced",
  });
  return route.ok;
}

export type AiAvailability = {
  /** Every switch is on and the caller has ai:use: show AI features. */
  available: boolean;
  instanceEnabled: boolean;
  /** A provider is set up for ordinary workspace data. */
  configured: boolean;
  workspaceEnabled: boolean;
  /** Apps the workspace switched AI off for: hide AI in them. */
  disabledApps: AppKey[];
  /** AI may read the project for the caller; null when none was asked about. */
  projectEnabled: boolean | null;
  canUse: boolean;
  canManage: boolean;
  /** Where ordinary data goes: "cloud" provider or "local" endpoint. */
  destination: "cloud" | "local" | null;
  provider: string | null;
  zeroRetention: boolean;
  requireApprovalForWrites: boolean;
  autoTranslateComments: boolean;
  /** The model ordinary calls use (configured name); null when none. */
  model: string | null;
  features: {
    webSearch: boolean;
    storeConversations: boolean;
    autopilot: boolean;
    speech: boolean;
    /** Speech is set up, but this workspace's policy refuses it. */
    speechBlocked: boolean;
    showReasoning: boolean;
  };
};

/** What the web needs to show or hide AI (useAiAvailability). */
export async function aiAvailability(
  c: Context,
  projectId: string | null,
): Promise<AiAvailability> {
  const workspaceId = c.get("workspaceId") as string;
  const userId = c.get("userId") as string;
  const config = getAiInstanceConfig();
  const [workspace, can] = await Promise.all([
    loadWorkspaceAi(workspaceId),
    workspacePermissionChecker(c),
  ]);
  const policy = workspace.policy;
  let projectEnabled: boolean | null = null;
  if (projectId) {
    // The scope every AI route checks: AI on for the project, restricted
    // ones only where the workspace includes them, and a project role that
    // allows it. One the caller can't see answers like a missing one: off.
    const scope = await resolveAiScopeFor({ workspaceId, userId, can });
    projectEnabled = scope.projectIds.has(projectId);
  }
  const instanceEnabled = config.enabled;
  const route = instanceEnabled
    ? routeAiCall({
        instance: config,
        workspace: policy,
        workspaceApiKey: workspace.apiKey,
        dataTier: "private",
        tier: "balanced",
      })
    : null;
  const speech = instanceEnabled
    ? await resolveSpeechDestination(config)
    : null;
  const speechBlocked =
    speech !== null && speechRefusal(speech, config, policy) !== null;
  const canUse = can({ ai: ["use"] });
  const canManage = can({ ai: ["manage"] });
  const configured = Boolean(route?.ok);
  return {
    available:
      instanceEnabled &&
      configured &&
      policy.enabled &&
      projectEnabled !== false &&
      canUse,
    instanceEnabled,
    configured,
    workspaceEnabled: policy.enabled,
    disabledApps: policy.disabledApps,
    projectEnabled,
    canUse,
    canManage,
    destination: route?.ok ? route.destination.kind : null,
    provider: route?.ok ? route.destination.provider : null,
    zeroRetention: config.zeroRetention,
    requireApprovalForWrites: policy.requireApprovalForWrites,
    autoTranslateComments: policy.autoTranslateComments,
    model: route?.ok ? route.destination.model : null,
    features: {
      webSearch: webSearchConfigured(config) && policy.webSearchEnabled,
      storeConversations: policy.storeConversations,
      autopilot: policy.allowAutopilot,
      speech: speech !== null && !speechBlocked,
      speechBlocked,
      showReasoning: config.showReasoning,
    },
  };
}
