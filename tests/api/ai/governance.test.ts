import { describe, expect, it } from "vitest";
import { embeddingRoute } from "../../../apps/api/src/ai/embedding-endpoint";
import { aiPolicyView } from "../../../apps/api/src/ai/governance";
import {
  type AiInstanceConfig,
  aiInstanceConfigOf,
} from "../../../apps/api/src/ai/instance-config";
import {
  type AiDestination,
  allowedTarget,
  routeAiCall,
} from "../../../apps/api/src/ai/router";
import type { DataTier, ModelTier } from "../../../apps/api/src/ai/types";
import {
  DEFAULT_WORKSPACE_AI_POLICY,
  type WorkspaceAiPolicy,
} from "../../../apps/api/src/ai/workspace-settings";
import { resolveInstanceSettings } from "../../../apps/api/src/instance-settings/resolve";

// A workspace's AI governance: the provider and model allow-list and the
// stricter data routes. Both only ever narrow what the instance allows.

function instance(overrides: Partial<AiInstanceConfig> = {}): AiInstanceConfig {
  const base = aiInstanceConfigOf(
    resolveInstanceSettings({ env: { NODE_ENV: "test" }, rows: [] }),
    { NODE_ENV: "test" },
  );
  return {
    ...base,
    enabled: true,
    anthropicApiKey: "sk-ant-instance",
    models: { fast: "small", balanced: "medium", deep: "large" },
    ...overrides,
  };
}

const workspace = (overrides: Partial<WorkspaceAiPolicy> = {}) => ({
  ...DEFAULT_WORKSPACE_AI_POLICY,
  enabled: true,
  ...overrides,
});

const local = { baseUrl: "http://ollama:11434/v1", model: "llama", apiKey: "" };

const route = (
  config: AiInstanceConfig,
  policy: WorkspaceAiPolicy,
  dataTier: DataTier = "private",
  tier: ModelTier = "balanced",
) =>
  routeAiCall({
    instance: config,
    workspace: policy,
    workspaceApiKey: null,
    dataTier,
    tier,
  });

describe("the provider allow-list", () => {
  it("changes nothing while a workspace has no list", () => {
    const decision = route(instance(), workspace());
    expect(decision).toMatchObject({
      ok: true,
      destination: { provider: "anthropic", model: "medium" },
    });
  });

  it("refuses a provider that is not on the list", () => {
    const decision = route(
      instance({ local }),
      workspace({ allowedProviders: ["local"] }),
    );
    expect(decision).toMatchObject({ ok: false, code: "AI_ROUTE_BLOCKED" });
  });

  it("lets a listed provider through and never adds one", () => {
    const listed = workspace({
      allowedProviders: ["anthropic", "openai_compatible"],
    });
    expect(route(instance(), listed)).toMatchObject({
      ok: true,
      destination: { provider: "anthropic" },
    });
    // The instance has no OpenAI-compatible endpoint: listing it adds none.
    expect(
      route(instance({ provider: "openai_compatible" }), listed),
    ).toMatchObject({ ok: false, code: "AI_NOT_CONFIGURED" });
  });

  it('names the instance\'s own endpoint "local"', () => {
    const config = instance({ local, localOnly: true });
    expect(
      route(config, workspace({ allowedProviders: ["local"] })),
    ).toMatchObject({ ok: true, destination: { kind: "local" } });
    // "openai_compatible" is the cloud endpoint, not the local one.
    expect(
      route(config, workspace({ allowedProviders: ["openai_compatible"] })),
    ).toMatchObject({ ok: false, code: "AI_ROUTE_BLOCKED" });
  });

  it("covers the embeddings endpoint", () => {
    const destination: AiDestination = {
      kind: "cloud",
      provider: "openai_compatible",
      model: "embed-1",
      apiKey: "",
      baseUrl: "https://embed.example.com/v1",
      allowPrivate: false,
      workspaceKey: false,
    };
    const check = (policy: WorkspaceAiPolicy) =>
      embeddingRoute({
        destination,
        dataTier: "private",
        instance: instance(),
        workspace: policy,
      });
    expect(check(workspace()).ok).toBe(true);
    expect(check(workspace({ allowedProviders: ["anthropic"] }))).toMatchObject(
      { ok: false, code: "AI_ROUTE_BLOCKED" },
    );
    expect(check(workspace({ allowedModels: ["medium"] })).ok).toBe(false);
    expect(
      check(
        workspace({
          allowedProviders: ["openai_compatible"],
          allowedModels: ["embed-1"],
        }),
      ).ok,
    ).toBe(true);
  });
});

describe("the model allow-list", () => {
  it("uses the tier's own model when it is listed", () => {
    const policy = workspace({ allowedModels: ["small", "medium"] });
    expect(route(instance(), policy, "private", "fast")).toMatchObject({
      ok: true,
      destination: { model: "small" },
    });
  });

  it("falls back to a listed model of another tier", () => {
    const policy = workspace({ allowedModels: ["medium"] });
    for (const tier of ["fast", "deep"] as const) {
      expect(route(instance(), policy, "private", tier)).toMatchObject({
        ok: true,
        destination: { provider: "anthropic", model: "medium" },
      });
    }
  });

  it("refuses the call when no listed model is offered", () => {
    const policy = workspace({ allowedModels: ["some-other-model"] });
    expect(route(instance(), policy)).toMatchObject({
      ok: false,
      code: "AI_ROUTE_BLOCKED",
    });
    // A listed name the instance does not use is never routed to.
    const decision = route(
      instance(),
      workspace({ allowedModels: ["some-other-model", "large"] }),
    );
    expect(decision).toMatchObject({
      ok: true,
      destination: { model: "large" },
    });
  });

  it("applies to the local model too", () => {
    const config = instance({ local, localOnly: true });
    expect(
      route(config, workspace({ allowedModels: ["medium"] })),
    ).toMatchObject({ ok: false, code: "AI_ROUTE_BLOCKED" });
    expect(
      route(config, workspace({ allowedModels: ["llama"] })),
    ).toMatchObject({ ok: true, destination: { model: "llama" } });
  });
});

describe("a workspace's data routes", () => {
  it("can make a tier stricter", () => {
    const config = instance({ local });
    expect(allowedTarget("private", config, workspace())).toBe("cloud");
    expect(
      allowedTarget(
        "private",
        config,
        workspace({ dataRoutes: { private: "local" } }),
      ),
    ).toBe("local");
    expect(
      allowedTarget(
        "restricted",
        config,
        workspace({ dataRoutes: { restricted: "blocked" } }),
      ),
    ).toBe("blocked");
    // Other tiers keep following the instance.
    expect(
      allowedTarget(
        "public",
        config,
        workspace({ dataRoutes: { private: "local" } }),
      ),
    ).toBe("cloud");
  });

  it("never loosens the instance", () => {
    const strict = instance({
      local,
      route: { restricted: "blocked", private: "local" },
    });
    const policy = workspace({
      dataRoutes: { restricted: "local", private: "local" },
    });
    expect(allowedTarget("restricted", strict, policy)).toBe("blocked");
    expect(allowedTarget("private", strict, policy)).toBe("local");
    expect(
      allowedTarget(
        "public",
        instance({ local, localOnly: true }),
        workspace({ dataRoutes: {} }),
      ),
    ).toBe("local");
  });

  it("refuses data a workspace blocks, with its own message", () => {
    const decision = route(
      instance(),
      workspace({ dataRoutes: { private: "blocked" } }),
    );
    expect(decision).toMatchObject({ ok: false, code: "AI_ROUTE_BLOCKED" });
    expect(!decision.ok && decision.message).toContain("workspace");
    expect(
      route(
        instance(),
        workspace({ dataRoutes: { private: "blocked" } }),
        "public",
      ).ok,
    ).toBe(true);
  });

  it("sends a local-only tier to the local model or nowhere", () => {
    const policy = workspace({ dataRoutes: { private: "local" } });
    expect(route(instance({ local }), policy)).toMatchObject({
      ok: true,
      destination: { kind: "local", model: "llama" },
    });
    expect(route(instance(), policy)).toMatchObject({
      ok: false,
      code: "AI_ROUTE_BLOCKED",
    });
  });
});

describe("the effective policy shown to admins", () => {
  const view = (
    config: AiInstanceConfig,
    policy: WorkspaceAiPolicy,
    speech: AiDestination | null = null,
  ) =>
    aiPolicyView({
      instance: config,
      workspace: policy,
      workspaceApiKey: null,
      embeddings: null,
      speech,
    });
  const routeOf = (
    config: AiInstanceConfig,
    policy: WorkspaceAiPolicy,
    dataTier: DataTier,
  ) => view(config, policy).routes.find((row) => row.dataTier === dataTier);

  it("lists what the instance offers and what the list lets through", () => {
    const result = view(
      instance({ local }),
      workspace({ allowedProviders: ["anthropic"], allowedModels: ["medium"] }),
    );
    expect(result.providers).toEqual([
      { id: "anthropic", offered: true, allowed: true },
      { id: "local", offered: true, allowed: false },
    ]);
    expect(result.models).toEqual([
      {
        model: "small",
        provider: "anthropic",
        uses: ["fast"],
        allowed: false,
        priced: false,
      },
      {
        model: "medium",
        provider: "anthropic",
        uses: ["balanced"],
        allowed: true,
        priced: false,
      },
      {
        model: "large",
        provider: "anthropic",
        uses: ["deep"],
        allowed: false,
        priced: false,
      },
      {
        model: "llama",
        provider: "local",
        uses: ["local"],
        allowed: false,
        priced: false,
      },
    ]);
    expect(result.embeddingsAllowed).toBeNull();
  });

  it("offers the speech model, but not a cloud one on a local-only server", () => {
    const speech: AiDestination = {
      kind: "cloud",
      provider: "openai_compatible",
      model: "whisper-1",
      apiKey: "",
      baseUrl: "https://speech.example/v1",
      allowPrivate: false,
      workspaceKey: false,
    };
    const policy = workspace({ allowedModels: ["medium"] });
    expect(view(instance(), policy, speech).models).toContainEqual({
      model: "whisper-1",
      provider: "openai_compatible",
      uses: ["speech"],
      allowed: false,
      priced: false,
    });
    expect(
      view(instance({ local, localOnly: true }), policy, speech).models.some(
        ({ uses }) => uses.includes("speech"),
      ),
    ).toBe(false);
  });

  it("keeps list entries the instance no longer offers visible", () => {
    const result = view(
      instance(),
      workspace({
        allowedProviders: ["anthropic", "local"],
        allowedModels: ["medium", "retired-model"],
      }),
    );
    expect(result.providers).toContainEqual({
      id: "local",
      offered: false,
      allowed: true,
    });
    expect(result.models).toContainEqual({
      model: "retired-model",
      provider: null,
      uses: [],
      allowed: true,
      priced: false,
    });
  });

  it("says where each kind of data goes, and why not", () => {
    const config = instance({ local, redaction: true });
    expect(routeOf(config, workspace(), "private")).toEqual({
      dataTier: "private",
      instanceTarget: "cloud",
      target: "cloud",
      provider: "anthropic",
      model: "medium",
      redacted: true,
      blockedBy: null,
    });
    expect(routeOf(config, workspace(), "restricted")).toMatchObject({
      target: "local",
      provider: "local",
      model: "llama",
      redacted: false,
      blockedBy: null,
    });
    expect(
      routeOf(
        config,
        workspace({ dataRoutes: { restricted: "blocked" } }),
        "restricted",
      ),
    ).toMatchObject({
      instanceTarget: "local",
      target: "blocked",
      blockedBy: "workspace",
    });
    expect(
      routeOf(
        instance({ route: { restricted: "blocked", private: "cloud" } }),
        workspace(),
        "restricted",
      ),
    ).toMatchObject({ target: "blocked", blockedBy: "instance" });
    expect(routeOf(instance(), workspace(), "restricted")).toMatchObject({
      target: "local",
      blockedBy: "no_local_model",
    });
    expect(
      routeOf(config, workspace({ allowedProviders: ["local"] }), "private"),
    ).toMatchObject({ target: "cloud", blockedBy: "allow_list" });
    expect(
      routeOf(instance({ anthropicApiKey: "" }), workspace(), "private"),
    ).toMatchObject({ blockedBy: "not_configured" });
  });
});
