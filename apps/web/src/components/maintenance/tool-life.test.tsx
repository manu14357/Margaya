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
import type { ToolDetail, ToolLife } from "@/fetchers/tool/tools";
import { getNotificationContent } from "@/lib/notification-text";
import { ToolLifeSection } from "./tool-life";

// Tool life on the tool page: the count against its limit, who may count,
// reset or allow it past the limit, and the log.

const m = vi.hoisted(() => ({
  recordToolUses: vi.fn(),
  resetToolLife: vi.fn(),
  overrideToolLife: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/tool/tools", async (original) => ({
  ...(await original<typeof import("@/fetchers/tool/tools")>()),
  recordToolUses: m.recordToolUses,
  resetToolLife: m.resetToolLife,
  overrideToolLife: m.overrideToolLife,
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const life = (overrides: Partial<ToolLife> = {}): ToolLife => ({
  limit: 10,
  used: 4,
  remaining: 6,
  dueAt: 9,
  state: "ok",
  override: null,
  ...overrides,
});

const tool = (overrides: Partial<ToolDetail> = {}) =>
  ({
    id: "t1",
    number: "T-1",
    name: "Mill 6 mm",
    life: life(),
    lifeLog: [],
    ...overrides,
  }) as ToolDetail;

function show(
  value: ToolDetail,
  can: { issue?: boolean; update?: boolean } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToolLifeSection
        workspaceId="w1"
        tool={value}
        canIssue={can.issue ?? false}
        canUpdate={can.update ?? false}
        canReadOrders={false}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("tool life", () => {
  it("asks for a limit when nothing is counted yet", () => {
    show(tool({ life: life({ limit: null, used: 0, remaining: null }) }));
    expect(screen.getByText("maintenance:tools.life.empty")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the count against the limit and the uses left", () => {
    show(tool());
    expect(
      screen.getByText(/maintenance:tools\.life\.usedOf.*"used":"4".*"10"/),
    ).toBeVisible();
    expect(
      screen.getByText(/maintenance:tools\.life\.remaining/),
    ).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
  });

  it("lets only tool managers allow a spent tool past its limit", () => {
    const spent = tool({
      life: life({ used: 10, remaining: 0, state: "spent" }),
    });
    const { unmount } = show(spent, { issue: true });
    expect(
      screen.getByText("maintenance:tools.life.state.spent"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "maintenance:tools.life.count" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "maintenance:tools.life.override" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "maintenance:tools.life.reset" }),
    ).toBeNull();
    unmount();

    show(spent, { update: true });
    expect(
      screen.getByRole("button", { name: "maintenance:tools.life.override" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "maintenance:tools.life.reset" }),
    ).toBeVisible();
  });

  it("counts a correction as a negative number of uses", async () => {
    m.recordToolUses.mockResolvedValue(tool());
    show(tool(), { issue: true });
    fireEvent.click(
      screen.getByRole("button", { name: "maintenance:tools.life.count" }),
    );
    const uses = await screen.findByLabelText("maintenance:tools.life.uses");
    fireEvent.change(uses, { target: { value: "0" } });
    const submit = screen.getAllByRole("button", {
      name: "maintenance:tools.life.count",
    });
    const confirm = submit[submit.length - 1] as HTMLElement;
    expect(confirm).toBeDisabled();
    fireEvent.change(uses, { target: { value: "-2" } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(m.recordToolUses).toHaveBeenCalledWith("t1", {
        quantity: -2,
        note: null,
      }),
    );
  });

  it("needs a reason to allow a tool past its limit", async () => {
    m.overrideToolLife.mockResolvedValue(tool());
    show(tool({ life: life({ used: 10, remaining: 0, state: "spent" }) }), {
      update: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "maintenance:tools.life.override" }),
    );
    const reason = await screen.findByLabelText(
      "maintenance:tools.life.reason",
    );
    const buttons = screen.getAllByRole("button", {
      name: "maintenance:tools.life.override",
    });
    const confirm = buttons[buttons.length - 1] as HTMLElement;
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "  Last batch  " } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(m.overrideToolLife).toHaveBeenCalledWith("t1", "Last batch"),
    );
  });

  it("lists the log with the override reason", () => {
    show(
      tool({
        life: life({
          used: 10,
          remaining: 0,
          state: "overridden",
          override: { reason: "Last batch", at: "2026-12-22T10:00:00.000Z" },
        }),
        lifeLog: [
          {
            id: "e1",
            kind: "use",
            quantity: 3,
            usedAfter: 10,
            workOrder: { id: "wo1", number: "WO-7" },
            note: null,
            by: null,
            createdAt: "2026-12-22T09:00:00.000Z",
          },
        ],
      }),
    );
    expect(
      screen.getByText("maintenance:tools.life.state.overridden"),
    ).toBeVisible();
    expect(screen.getByText(/"reason":"Last batch"/)).toBeVisible();
    expect(
      screen.getByText(/maintenance:tools\.life\.entry\.used/),
    ).toBeVisible();
    expect(screen.getByText(/"number":"WO-7"/)).toBeVisible();
  });
});

describe("tool life notice", () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    `${key} ${options?.left ?? ""}`.trim();
  const notice = (used: number) => ({
    type: "tool_life_due",
    title: null,
    content: null,
    eventData: { toolId: "t1", used, limit: 10 },
  });

  it("says how many uses are left, or that the limit is reached", () => {
    expect(getNotificationContent(notice(9), t)).toBe(
      "notifications:events.tool_life_due.content 1",
    );
    expect(getNotificationContent(notice(10), t)).toBe(
      "notifications:events.tool_life_due.spent",
    );
  });
});
