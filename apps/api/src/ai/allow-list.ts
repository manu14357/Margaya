import type { AiDestination } from "./router";

// A workspace's provider and model allow-list. It is a filter over the
// destinations the instance already offers, so it can only narrow them: a
// name the instance does not route to has no effect. Null means no list.
// Every destination is checked where it is chosen (ai/router.ts for model
// calls, ai/embedding-endpoint.ts for embeddings), which is the only way
// the gateway gets one.

/** "local" is the operator's own endpoint, whatever protocol it speaks. */
export const ALLOW_LIST_PROVIDERS = [
  "anthropic",
  "openai_compatible",
  "fake",
  "local",
] as const;

export type AllowListProvider = (typeof ALLOW_LIST_PROVIDERS)[number];

export type AiAllowList = {
  allowedProviders: readonly string[] | null;
  allowedModels: readonly string[] | null;
};

export const NO_ALLOW_LIST: AiAllowList = {
  allowedProviders: null,
  allowedModels: null,
};

export const ALLOW_LIST_BLOCKED = {
  ok: false,
  code: "AI_ROUTE_BLOCKED",
  message: "The workspace's AI policy does not allow this provider or model",
} as const;

/** The name a destination has in the allow-list. */
export function allowListProvider(
  destination: Pick<AiDestination, "kind" | "provider">,
): AllowListProvider {
  return destination.kind === "local" ? "local" : destination.provider;
}

export function providerAllowed(
  list: Partial<AiAllowList>,
  provider: AllowListProvider,
): boolean {
  return !list.allowedProviders || list.allowedProviders.includes(provider);
}

export function modelAllowed(
  list: Partial<AiAllowList>,
  model: string,
): boolean {
  return !list.allowedModels || list.allowedModels.includes(model);
}

/** May a call go to this destination under the workspace's allow-list? */
export function destinationAllowed(
  list: Partial<AiAllowList>,
  destination: Pick<AiDestination, "kind" | "provider" | "model">,
): boolean {
  return (
    providerAllowed(list, allowListProvider(destination)) &&
    modelAllowed(list, destination.model)
  );
}
