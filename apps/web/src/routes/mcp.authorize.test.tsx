import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  getRequest: vi.fn(),
  submit: vi.fn(),
  assign: vi.fn(),
  session: { data: null as unknown, isPending: false },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  useNavigate: () => m.navigate,
  useSearch: () => ({ request_id: "request-1" }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => m.session },
}));
vi.mock("@/fetchers/mcp/get-authorization-request", () => ({
  getMcpAuthorizationRequest: m.getRequest,
}));
vi.mock("@/fetchers/mcp/submit-authorization-decision", () => ({
  submitMcpAuthorizationDecision: m.submit,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/auth/layout", () => ({
  AuthLayout: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/ui/error-display", () => ({
  GoHomeButton: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { Route } = await import("./mcp.authorize");
const Page = (Route as unknown as { options: { component: ComponentType } })
  .options.component;

const REQUEST = {
  clientName: "Editor",
  redirectUri: "https://editor.example/callback",
  resource: "mcp" as const,
  writeRequested: false,
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.session = { data: { user: { id: "user-1" } }, isPending: false };
  m.getRequest.mockResolvedValue(REQUEST);
  m.submit.mockResolvedValue("https://editor.example/callback?code=c");
  vi.stubGlobal("location", { assign: m.assign });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MCP consent page", () => {
  it("marks an app nobody checked, and not one with a published document", async () => {
    renderPage();
    expect(await screen.findByText("auth:mcp.unverified")).toBeTruthy();
    expect(screen.getByText("auth:mcp.endpointMcp")).toBeTruthy();
    cleanup();

    m.getRequest.mockResolvedValue({
      ...REQUEST,
      metadataHost: "editor.example",
      resource: "a2a",
    });
    renderPage();
    expect(await screen.findByText("editor.example")).toBeTruthy();
    expect(screen.queryByText("auth:mcp.unverified")).toBeNull();
    expect(screen.getByText("auth:mcp.endpointA2a")).toBeTruthy();
  });

  it("approves read-only unless the person ticks the box, whatever the app asked", async () => {
    m.getRequest.mockResolvedValue({ ...REQUEST, writeRequested: true });
    renderPage();
    const box = await screen.findByRole("checkbox");
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("auth:mcp.allowChangesRequested")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "auth:mcp.approve" }));
    await waitFor(() =>
      expect(m.submit).toHaveBeenCalledWith("request-1", true, false),
    );
    await waitFor(() =>
      expect(m.assign).toHaveBeenCalledWith(
        "https://editor.example/callback?code=c",
      ),
    );
  });

  it("sends the person's choice to allow changes", async () => {
    renderPage();
    const box = await screen.findByRole("checkbox");
    expect(screen.getByText("auth:mcp.allowChangesHint")).toBeTruthy();
    fireEvent.click(box);
    await waitFor(() => expect(box.getAttribute("aria-checked")).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "auth:mcp.approve" }));
    await waitFor(() =>
      expect(m.submit).toHaveBeenCalledWith("request-1", true, true),
    );
  });

  it("denies without asking for anything", async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "auth:mcp.deny" }),
    );
    await waitFor(() =>
      expect(m.submit).toHaveBeenCalledWith("request-1", false, false),
    );
  });

  it("asks a signed-out person to sign in first", async () => {
    m.session = { data: null, isPending: false };
    renderPage();
    expect(await screen.findByText("auth:mcp.signInTitle")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
