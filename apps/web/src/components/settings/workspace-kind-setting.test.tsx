import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceKindSetting } from "./workspace-kind-setting";

const mocks = vi.hoisted(() => ({
  kind: "both" as "projects" | "manufacturing" | "both",
  admin: true,
  preview: vi.fn(),
  mutate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: { kind?: string }) =>
      values?.kind ? `${key}:${values.kind}` : key,
  }),
}));
vi.mock("@/components/settings-layout", () => ({
  SettingsSection: ({
    title,
    children,
  }: {
    title: string;
    children: ReactNode;
  }) => (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));
vi.mock("@/hooks/use-workspace-kind", () => ({
  useWorkspaceKind: () => ({
    kind: mocks.kind,
    showsManufacturing: mocks.kind !== "projects",
    isLoading: false,
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWebhooks: () => mocks.admin,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/fetchers/workspace/workspace-kind", () => ({
  previewWorkspaceKind: mocks.preview,
}));
vi.mock("@/hooks/mutations/workspace/use-switch-workspace-kind", () => ({
  useSwitchWorkspaceKind: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));

function renderSetting(canEdit = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceKindSetting workspaceId="ws-1" canEdit={canEdit} />
    </QueryClientProvider>,
  );
}

function choose(kind: string) {
  const radio = document.querySelector<HTMLInputElement>(
    `input[type="radio"][value="${kind}"]`,
  );
  if (!radio) throw new Error(`no ${kind} card`);
  fireEvent.click(radio);
}

beforeEach(() => {
  mocks.kind = "both";
  mocks.admin = true;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WorkspaceKindSetting", () => {
  it("shows the current type and changes nothing until confirmed", async () => {
    mocks.preview.mockResolvedValue({
      from: "both",
      to: "projects",
      turnOn: [],
      turnOff: ["sales", "production"],
      kept: [
        { key: "lots", reason: "S stock on hand" },
        { key: "inventory", neededBy: "lots" },
      ],
    });
    renderSetting();
    expect(
      document.querySelector<HTMLInputElement>('input[value="both"]')?.checked,
    ).toBe(true);

    choose("projects");
    expect(mocks.preview).toHaveBeenCalledWith("ws-1", "projects");
    await screen.findByText("workspaceKind:switch.turnOff");
    expect(screen.getByText("workspaceKind:switch.turnOffNote")).toBeTruthy();
    expect(screen.getByText("workspaceKind:switch.kept")).toBeTruthy();
    expect(screen.getByText("S stock on hand")).toBeTruthy();
    expect(screen.getByText("workspaceKind:switch.neededBy")).toBeTruthy();
    expect(mocks.mutate).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "workspaceKind:switch.confirm:workspaceKind:kinds.projects.title",
      }),
    );
    expect(mocks.mutate).toHaveBeenCalledWith("projects", expect.anything());
  });

  it("says so when the apps stay as they are", async () => {
    mocks.preview.mockResolvedValue({
      from: "both",
      to: "manufacturing",
      turnOn: [],
      turnOff: [],
      kept: [],
    });
    renderSetting();
    choose("manufacturing");
    await screen.findByText("workspaceKind:switch.noAppChange");
    expect(screen.getByText("workspaceKind:switch.homePlant")).toBeTruthy();
  });

  it("offers a retry when the preview fails, and no confirm", async () => {
    mocks.preview.mockRejectedValue(new Error("down"));
    renderSetting();
    choose("projects");
    await screen.findByText("workspaceKind:switch.previewError");
    const confirm = screen.getByRole("button", {
      name: "workspaceKind:switch.confirm:workspaceKind:kinds.projects.title",
    });
    expect(confirm.hasAttribute("disabled")).toBe(true);
  });

  it("is read-only for people who may not change settings", async () => {
    mocks.admin = false;
    renderSetting();
    expect(screen.getByText("workspaceKind:setting.onlyAdmins")).toBeTruthy();
    for (const radio of document.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    )) {
      expect(radio.disabled).toBe(true);
    }
    await waitFor(() => expect(mocks.preview).not.toHaveBeenCalled());
  });
});
