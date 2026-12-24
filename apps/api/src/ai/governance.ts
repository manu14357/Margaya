import {
  type AllowListProvider,
  allowListProvider,
  destinationAllowed,
  modelAllowed,
  providerAllowed,
} from "./allow-list";
import { embeddingRoute } from "./embedding-endpoint";
import { type AiInstanceConfig, hasLocalEndpoint } from "./instance-config";
import { priceOf } from "./pricing";
import {
  type AiDestination,
  allowedTarget,
  instanceTarget,
  type RouteTarget,
  routeAiCall,
} from "./router";
import {
  DATA_TIERS,
  type DataTier,
  MODEL_TIERS,
  type ModelTier,
} from "./types";
import type { WorkspaceAiPolicy } from "./workspace-settings";

// What a workspace's AI policy comes to, for its admins: the providers and
// models the instance offers it and which of them its allow-list lets
// through, and where each data tier ends up. Pure, and computed with the
// same functions the gateway routes with, so the page cannot drift from
// what is enforced.

export type ModelUse = ModelTier | "local" | "embeddings" | "speech";

export type PolicyProvider = {
  id: string;
  /** The instance routes this workspace's calls there. */
  offered: boolean;
  allowed: boolean;
};

export type PolicyModel = {
  model: string;
  /** Null: on the workspace's list, but the instance does not offer it. */
  provider: AllowListProvider | null;
  uses: ModelUse[];
  allowed: boolean;
  /** Its cost is known; otherwise it counts as $0 and no budget stops it. */
  priced: boolean;
};

export type PolicyRoute = {
  dataTier: DataTier;
  /** What the instance alone would do. */
  instanceTarget: RouteTarget;
  /** After the workspace's local-only switch and data routes. */
  target: RouteTarget;
  provider: AllowListProvider | null;
  model: string | null;
  redacted: boolean;
  /** Why nothing of this tier is sent; null when it is. */
  blockedBy:
    | "instance"
    | "workspace"
    | "allow_list"
    | "no_local_model"
    | "not_configured"
    | null;
};

export type AiPolicyView = {
  providers: PolicyProvider[];
  models: PolicyModel[];
  routes: PolicyRoute[];
  /** Embeddings (semantic search) may go to their endpoint; null: none set. */
  embeddingsAllowed: boolean | null;
};

type Offered = { destination: AiDestination; use: ModelUse };

/** Every destination the instance could send this workspace's calls to. */
function offeredDestinations(input: {
  instance: AiInstanceConfig;
  workspace: WorkspaceAiPolicy;
  workspaceApiKey: string | null;
  embeddings: AiDestination | null;
  speech: AiDestination | null;
}): Offered[] {
  const { instance, workspace } = input;
  // Without the workspace's own narrowing: what it could allow.
  const open: WorkspaceAiPolicy = {
    ...workspace,
    localOnly: false,
    dataRoutes: {},
    allowedProviders: null,
    allowedModels: null,
  };
  const offered: Offered[] = [];
  if (!instance.localOnly) {
    for (const tier of MODEL_TIERS) {
      // Public data goes to the cloud provider unless the instance is
      // local-only, so this asks for the cloud model of each tier.
      const route = routeAiCall({
        instance,
        workspace: open,
        workspaceApiKey: input.workspaceApiKey,
        dataTier: "public",
        tier,
      });
      if (route.ok && route.destination.kind === "cloud") {
        offered.push({ destination: route.destination, use: tier });
      }
    }
  }
  if (hasLocalEndpoint(instance)) {
    const route = routeAiCall({
      instance: { ...instance, localOnly: true },
      workspace: open,
      workspaceApiKey: null,
      dataTier: "public",
      tier: "balanced",
    });
    if (route.ok)
      offered.push({ destination: route.destination, use: "local" });
  }
  if (input.embeddings) {
    offered.push({ destination: input.embeddings, use: "embeddings" });
  }
  // Under "Local only" a cloud speech service is no choice to offer.
  if (input.speech && (input.speech.kind === "local" || !instance.localOnly)) {
    offered.push({ destination: input.speech, use: "speech" });
  }
  return offered;
}

export function aiPolicyView(input: {
  instance: AiInstanceConfig;
  workspace: WorkspaceAiPolicy;
  workspaceApiKey: string | null;
  /** resolveEmbeddingDestination(instance). */
  embeddings: AiDestination | null;
  /** resolveSpeechDestination(instance). */
  speech: AiDestination | null;
}): AiPolicyView {
  const { instance, workspace } = input;
  const offered = offeredDestinations(input);

  const providers = new Map<string, PolicyProvider>();
  const models = new Map<string, PolicyModel>();
  for (const { destination, use } of offered) {
    const provider = allowListProvider(destination);
    providers.set(provider, {
      id: provider,
      offered: true,
      allowed: providerAllowed(workspace, provider),
    });
    if (!destination.model) continue;
    const known = models.get(destination.model);
    if (known) {
      if (!known.uses.includes(use)) known.uses.push(use);
    } else {
      models.set(destination.model, {
        model: destination.model,
        provider,
        uses: [use],
        allowed: modelAllowed(workspace, destination.model),
        priced: priceOf(destination.model) !== null,
      });
    }
  }
  // Names on the list the instance no longer offers stay visible, so an
  // admin can see and remove them.
  for (const id of workspace.allowedProviders ?? []) {
    if (!providers.has(id)) {
      providers.set(id, { id, offered: false, allowed: true });
    }
  }
  for (const model of workspace.allowedModels ?? []) {
    if (!models.has(model)) {
      models.set(model, {
        model,
        provider: null,
        uses: [],
        allowed: true,
        priced: priceOf(model) !== null,
      });
    }
  }

  const routes = DATA_TIERS.map((dataTier): PolicyRoute => {
    const server = instanceTarget(dataTier, instance);
    const target = allowedTarget(dataTier, instance, workspace);
    const base = {
      dataTier,
      instanceTarget: server,
      target,
      provider: null,
      model: null,
      redacted: false,
    };
    if (target === "blocked") {
      return {
        ...base,
        blockedBy: server === "blocked" ? "instance" : "workspace",
      };
    }
    const route = routeAiCall({
      instance,
      workspace,
      workspaceApiKey: input.workspaceApiKey,
      dataTier,
      tier: "balanced",
    });
    if (route.ok) {
      return {
        ...base,
        provider: allowListProvider(route.destination),
        model: route.destination.model,
        redacted: route.redact,
        blockedBy: null,
      };
    }
    return {
      ...base,
      blockedBy:
        target === "local" && !hasLocalEndpoint(instance)
          ? "no_local_model"
          : route.code === "AI_NOT_CONFIGURED"
            ? "not_configured"
            : "allow_list",
    };
  });

  return {
    providers: [...providers.values()],
    models: [...models.values()],
    routes,
    embeddingsAllowed: input.embeddings
      ? destinationAllowed(workspace, input.embeddings) &&
        embeddingRoute({
          destination: input.embeddings,
          dataTier: "private",
          instance,
          workspace,
        }).ok
      : null,
  };
}
