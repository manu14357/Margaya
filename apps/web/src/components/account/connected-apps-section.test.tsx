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
import type { ConnectedApp } from "@/fetchers/user/get-account-security";
import { accountSecurityQueryKey } from "@/hooks/queries/user/use-account-security";
import { ConnectedAppsSection } from "./connected-apps-section";

const m = vi.hoisted(() => ({
  revokeConnection: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: m.toastSuccess, error: m.toastError },
}));
vi.mock("@/fetchers/user/revoke-connection", () => ({
  default: m.revokeConnection,
}));

const base = "settings:securityPage.connections";

const app = (overrides: Partial<ConnectedApp> = {}): ConnectedApp => ({
  id: "grant-1",
  clientName: "Editor",
  clientHost: null,
  resource: "mcp",
  write: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  lastUsedAt: null,
  expiresAt: "2027-03-01T10:00:00.000Z",
  ...overrides,
});

let queryClient: QueryClient;

function renderSection(ui: ReactNode) {
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  queryClient = new QueryClient();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ConnectedAppsSection", () => {
  it("shows loading, error and empty states", () => {
    const { rerender, container } = renderSection(
      <ConnectedAppsSection
        connections={undefined}
        isLoading
        isError={false}
      />,
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    rerender(
      <QueryClientProvider client={queryClient}>
        <ConnectedAppsSection
          connections={undefined}
          isLoading={false}
          isError
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText(`${base}.loadError`)).toBeTruthy();

    rerender(
      <QueryClientProvider client={queryClient}>
        <ConnectedAppsSection
          connections={[]}
          isLoading={false}
          isError={false}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText(`${base}.empty`)).toBeTruthy();
  });

  it("says what each app may do and whether anyone checked it", () => {
    renderSection(
      <ConnectedAppsSection
        connections={[
          app(),
          app({
            id: "grant-2",
            clientName: "Planner",
            clientHost: "planner.example",
            resource: "a2a",
            write: true,
            lastUsedAt: "2026-12-02T10:00:00.000Z",
          }),
          app({ id: "grant-3", clientName: null }),
        ]}
        isLoading={false}
        isError={false}
      />,
    );

    expect(screen.getByText("Editor")).toBeTruthy();
    expect(screen.getByText("Planner")).toBeTruthy();
    expect(screen.getByText(`${base}.unknownApp`)).toBeTruthy();
    // Two read-only apps nobody checked, one verified app that may write.
    expect(screen.getAllByText(`${base}.readOnly`)).toHaveLength(2);
    expect(screen.getAllByText(`${base}.unverified`)).toHaveLength(2);
    expect(screen.getAllByText(`${base}.readWrite`)).toHaveLength(1);
    expect(
      screen.getByText(new RegExp(`${base}.publishedBy .*planner.example`)),
    ).toBeTruthy();
    expect(screen.getByText(new RegExp(`${base}.viaA2a`))).toBeTruthy();
    expect(screen.getAllByText(new RegExp(`${base}.neverUsed`))).toHaveLength(
      2,
    );
  });

  it("disconnects one app and reloads the list", async () => {
    m.revokeConnection.mockResolvedValueOnce({ revoked: true });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    renderSection(
      <ConnectedAppsSection
        connections={[app(), app({ id: "grant-2", clientName: "Planner" })]}
        isLoading={false}
        isError={false}
      />,
    );

    fireEvent.click(
      screen.getByLabelText(`${base}.disconnectAria {"app":"Planner"}`),
    );
    await waitFor(() =>
      expect(m.toastSuccess).toHaveBeenCalledWith(`${base}.disconnected`),
    );
    expect(m.revokeConnection).toHaveBeenCalledWith("grant-2");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: accountSecurityQueryKey,
    });
  });

  it("reports a failed disconnect", async () => {
    m.revokeConnection.mockRejectedValueOnce(new Error("nope"));
    renderSection(
      <ConnectedAppsSection
        connections={[app()]}
        isLoading={false}
        isError={false}
      />,
    );
    fireEvent.click(
      screen.getByLabelText(`${base}.disconnectAria {"app":"Editor"}`),
    );
    await waitFor(() =>
      expect(m.toastError).toHaveBeenCalledWith(`${base}.error`),
    );
  });
});
