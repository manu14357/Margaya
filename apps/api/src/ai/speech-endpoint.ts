import { ALLOW_LIST_BLOCKED, destinationAllowed } from "./allow-list";
import { isPrivateHost } from "./embedding-endpoint";
import { type AiInstanceConfig, speechConfigured } from "./instance-config";
import type { AiDestination } from "./router";
import type { WorkspaceAiPolicy } from "./workspace-settings";

// Where recordings go, and whether a workspace lets them. The speech
// endpoint is the instance's own choice, so the route of private data does
// not apply to it; "Local only" and the workspace's provider and model
// lists do, as for every other call.

/** Fish Audio picks a model itself when none is set; lists need a name. */
export const FISH_DEFAULT_MODEL = "fish-audio-default";

/** The model's name in the lists and the usage ledger. */
export const speechModelName = (instance: AiInstanceConfig): string =>
  instance.speech.model ||
  (instance.speech.format === "fish" ? FISH_DEFAULT_MODEL : "");

/** The speech destination, or null when none is set up. */
export async function resolveSpeechDestination(
  instance: AiInstanceConfig,
): Promise<AiDestination | null> {
  if (!speechConfigured(instance)) return null;
  let local = false;
  try {
    local = await isPrivateHost(new URL(instance.speech.baseUrl).hostname);
  } catch {
    return null;
  }
  return {
    kind: local ? "local" : "cloud",
    provider: "openai_compatible",
    model: speechModelName(instance),
    apiKey: instance.speech.apiKey,
    baseUrl: instance.speech.baseUrl,
    allowPrivate: local,
    workspaceKey: false,
  };
}

export type SpeechPolicy = Pick<WorkspaceAiPolicy, "localOnly"> &
  Partial<Pick<WorkspaceAiPolicy, "allowedProviders" | "allowedModels">>;

/** May a recording of this workspace go there? The reason when not. Pure. */
export function speechRefusal(
  destination: AiDestination,
  instance: Pick<AiInstanceConfig, "localOnly">,
  policy: SpeechPolicy,
): string | null {
  if (
    destination.kind !== "local" &&
    (instance.localOnly || policy.localOnly)
  ) {
    return "This workspace's data may only go to a local model, and the speech endpoint is not local";
  }
  return destinationAllowed(policy, destination)
    ? null
    : ALLOW_LIST_BLOCKED.message;
}
