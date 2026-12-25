import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiSettings } from "@/fetchers/ai/ai";
import { AiGovernancePage } from "./ai-governance";

// Settings → Workspace → AI governance: the effective policy, the provider
// and model allow-list, retention periods and the usage export.

const m = vi.hoisted(() => ({
  mutateAsync: vi.fn(async (_patch: Record<string, unknown>) => ({})),
  query: {
    data: null as unknown,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
  canManage: true,
  exportCsv: vi.fn(async (_input: Record<string, unknown>) => "csv"),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.target ? `${key}:${options.target}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    workspace: { id: "w1" },
    canManageAi: () => m.canManage,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiSettings: () => m.query,
}));
vi.mock("@/hooks/mutations/ai/use-ai-mutations", () => ({
  useUpdateAiSettings: () => ({
    mutateAsync: m.mutateAsync,
    isPending: false,
  }),
}));
vi.mock("@/fetchers/ai/ai", () => ({ exportAiUsageCsv: m.exportCsv }));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./ai-usage-dashboard", () => ({
  UsageExportButton: ({ load }: { load: () => Promise<string> }) => (
    <button type="button" onClick={() => void load()}>
      export
    </button>
  ),
}));

function settings(
  workspace: Partial<AiSettings["workspace"]> = {},
  policy: Partial<AiSettings["policy"]> = {},
) {
  return {
    instance: { localAvailable: false, storePrompts: false },
    workspace: {
      allowedProviders: null,
      allowedModels: null,
      dataRoutes: {},
      runRetentionDays: null,
      promptRetentionDays: null,
      conversationRetentionDays: null,
      storeConversations: false,
      ...workspace,
    },
    policy: {
      providers: [
        { id: "anthropic", offered: true, allowed: true },
        { id: "local", offered: true, allowed: true },
      ],
      models: [
        {
          model: "small",
          provider: "anthropic",
          uses: ["fast"],
          allowed: true,
          priced: true,
        },
        {
          model: "medium",
          provider: "anthropic",
          uses: ["balanced", "deep"],
          allowed: true,
          priced: true,
        },
      ],
      routes: [
        {
          dataTier: "public",
          instanceTarget: "cloud",
          target: "cloud",
          provider: "anthropic",
          model: "medium",
          redacted: false,
          blockedBy: null,
        },
        {
          dataTier: "private",
          instanceTarget: "cloud",
          target: "cloud",
          provider: "anthropic",
          model: "medium",
          redacted: true,
          blockedBy: null,
        },
        {
          dataTier: "restricted",
          instanceTarget: "local",
          target: "local",
          provider: null,
          model: null,
          redacted: false,
          blockedBy: "no_local_model",
        },
      ],
      embeddingsAllowed: null,
      ...policy,
    },
  } as unknown as AiSettings;
}

function show(data: AiSettings | null, extra: Partial<typeof m.query> = {}) {
  m.query = { ...m.query, data, isLoading: false, isError: false, ...extra };
  return render(<AiGovernancePage />);
}

const tick = (name: string | RegExp) => screen.getByRole("checkbox", { name });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.canManage = true;
});

describe("AiGovernancePage", () => {
  it("tells people without ai:manage that they have no access", () => {
    m.canManage = false;
    show(null);
    expect(screen.getByText("ai:workspace.noAccess")).toBeTruthy();
    expect(screen.queryByText("ai:governance.policyTitle")).toBeNull();
  });

  it("offers a retry when the settings fail to load", () => {
    const refetch = vi.fn();
    show(null, { isError: true, refetch });
    fireEvent.click(screen.getByText("ai:usage.retry"));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows where each kind of data goes, and why not", () => {
    show(settings());
    const sent = screen.getByTestId("ai-policy-private");
    expect(sent.textContent).toContain("ai:providers.anthropic");
    expect(sent.textContent).toContain("medium");
    expect(sent.textContent).toContain("ai:governance.redacted");
    expect(screen.getByTestId("ai-policy-restricted").textContent).toBe(
      "ai:governance.notSent",
    );
    expect(
      screen.getByText("ai:governance.blocked.no_local_model"),
    ).toBeTruthy();
  });

  it("saves a narrowed provider and model list", () => {
    show(settings());
    // Nothing is limited yet, so there is nothing to save.
    const [saveLists] = screen.getAllByText("settings:save");
    expect((saveLists as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("ai:governance.limitProviders"));
    fireEvent.click(screen.getByLabelText("ai:governance.limitModels"));
    // Everything offered starts ticked; untick the local model and "small".
    fireEvent.click(tick("ai:destinations.local"));
    fireEvent.click(tick(/small/));
    fireEvent.click(saveLists as HTMLElement);
    expect(m.mutateAsync).toHaveBeenCalledWith({
      workspaceId: "w1",
      allowedProviders: ["anthropic"],
      allowedModels: ["medium"],
    });
  });

  it("refuses an empty list", () => {
    show(settings({ allowedProviders: ["anthropic"] }));
    fireEvent.click(tick("ai:providers.anthropic"));
    expect(screen.getByText("ai:governance.chooseOne")).toBeTruthy();
    const [saveLists] = screen.getAllByText("settings:save");
    expect((saveLists as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves retention periods and clears an emptied one", () => {
    show(settings({ runRetentionDays: 30 }));
    const run = screen.getByLabelText("ai:governance.runDays");
    const prompts = screen.getByLabelText("ai:governance.promptDays");
    expect((run as HTMLInputElement).value).toBe("30");
    // The server keeps no prompts and the workspace no chat history.
    expect(screen.getByText("ai:governance.promptDaysOff")).toBeTruthy();
    expect(screen.getByText("ai:governance.conversationDaysOff")).toBeTruthy();

    fireEvent.change(prompts, { target: { value: "0" } });
    expect(screen.getByText("ai:governance.invalidDays")).toBeTruthy();
    const saveRetention = screen.getAllByText("settings:save")[1];
    expect((saveRetention as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(prompts, { target: { value: "7" } });
    fireEvent.change(run, { target: { value: "" } });
    fireEvent.click(saveRetention as HTMLElement);
    expect(m.mutateAsync).toHaveBeenCalledWith({
      workspaceId: "w1",
      runRetentionDays: null,
      promptRetentionDays: 7,
      conversationRetentionDays: null,
    });
  });

  it("exports the chosen date range and refuses a reversed one", () => {
    show(settings());
    const from = screen.getByLabelText("ai:governance.exportFrom");
    const to = screen.getByLabelText("ai:governance.exportTo");
    fireEvent.change(from, { target: { value: "2026-10-01" } });
    fireEvent.change(to, { target: { value: "2026-10-31" } });
    fireEvent.click(screen.getByText("export"));
    expect(m.exportCsv).toHaveBeenCalledWith({
      workspaceId: "w1",
      from: "2026-10-01",
      to: "2026-10-31",
    });

    fireEvent.change(to, { target: { value: "2026-09-01" } });
    expect(screen.getByText("ai:governance.exportRangeInvalid")).toBeTruthy();
    expect(screen.queryByText("export")).toBeNull();
  });
});
