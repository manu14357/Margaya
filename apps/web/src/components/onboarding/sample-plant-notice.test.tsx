import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SamplePlantNotice } from "./sample-plant-notice";

const getSamplePlant = vi.fn();
let mayManage = false;

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/fetchers/module-help/sample-plant", () => ({
  getSamplePlant: (...args: unknown[]) => getSamplePlant(...args),
  loadSamplePlant: vi.fn(),
  removeSamplePlant: vi.fn(),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWebhooks: () => mayManage,
    isCheckingPermissions: false,
  }),
}));

const wrap = (children: ReactNode) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {children}
  </QueryClientProvider>
);

describe("SamplePlantNotice", () => {
  beforeEach(() => {
    getSamplePlant.mockReset();
    getSamplePlant.mockResolvedValue({ loaded: true, recordCount: 14 });
  });

  it("doesn't ask for the sample plant when the person can't manage the workspace", async () => {
    mayManage = false;
    render(wrap(<SamplePlantNotice workspaceId="ws" />));
    // The state route answers 403 to anyone else, so it must not be called.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getSamplePlant).not.toHaveBeenCalled();
    expect(
      screen.queryByText("onboarding:manufacturing.notice.title"),
    ).toBeNull();
  });

  it("shows the notice to an admin while the sample plant is loaded", async () => {
    mayManage = true;
    render(wrap(<SamplePlantNotice workspaceId="ws" />));
    await waitFor(() => expect(getSamplePlant).toHaveBeenCalledWith("ws"));
    expect(
      await screen.findByText("onboarding:manufacturing.notice.title"),
    ).toBeInTheDocument();
  });
});
