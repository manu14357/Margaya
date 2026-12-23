import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadTimeAlert, PromisedDateAlert } from "./delivery-check";

const m = vi.hoisted(() => ({
  apps: ["planning"] as string[],
  mayRead: true,
  check: null as Record<string, unknown> | null,
  asked: [] as unknown[],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadPlanning: () => m.mayRead }),
}));
vi.mock("@/hooks/queries/planning/use-planning", () => ({
  useDeliveryCheck: (_: string, query: unknown) => {
    if (query) m.asked.push(query);
    return { data: query ? m.check : undefined };
  },
}));
vi.mock("./planning-words", () => ({
  useDay: () => (day: string | null) => day ?? "",
  useQuantity: () => (value: string) => value,
}));
vi.mock("@/components/ai-commercial/ai-words", () => ({ AiWords: () => null }));

const query = {
  itemId: "i1",
  quantity: "5",
  date: "2027-01-10",
};

beforeEach(() => {
  m.apps = ["planning"];
  m.mayRead = true;
  m.asked = [];
  m.check = {
    date: "2027-01-20",
    requestedDate: "2027-01-10",
    fits: false,
    suggestedLeadDays: 12,
  };
});
afterEach(cleanup);

describe("the promised-date alert", () => {
  it("says the date can't be met and promises the earliest instead", async () => {
    const onUseDate = vi.fn();
    render(
      <PromisedDateAlert
        workspaceId="ws"
        query={query}
        onUseDate={onUseDate}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/planning:delivery.alertLate/)).toBeTruthy(),
    );
    expect(screen.getByRole("button").textContent).toContain("2027-01-20");
    fireEvent.click(screen.getByRole("button"));
    expect(onUseDate).toHaveBeenCalledWith("2027-01-20");
  });

  it("stays quiet while the date fits", async () => {
    m.check = { ...m.check, fits: true, date: "2027-01-05" };
    render(
      <PromisedDateAlert workspaceId="ws" query={query} onUseDate={vi.fn()} />,
    );
    await waitFor(() => expect(m.asked.length).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/alertLate/)).toBeNull();
  });

  it("asks nothing without a promised date, without Planning or without the right", async () => {
    const { rerender } = render(
      <PromisedDateAlert
        workspaceId="ws"
        query={{ itemId: "i1", quantity: "5" }}
        onUseDate={vi.fn()}
      />,
    );
    m.mayRead = false;
    rerender(
      <PromisedDateAlert workspaceId="ws" query={query} onUseDate={vi.fn()} />,
    );
    m.mayRead = true;
    m.apps = [];
    rerender(
      <PromisedDateAlert
        workspaceId="ws"
        query={{ ...query, quantity: "6" }}
        onUseDate={vi.fn()}
      />,
    );
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect(m.asked).toEqual([]);
    expect(screen.queryByText(/alertLate/)).toBeNull();
  });
});

describe("the lead-time alert", () => {
  it("says when the days typed are too few, and takes the days it needs", async () => {
    const onUse = vi.fn();
    render(
      <LeadTimeAlert
        workspaceId="ws"
        query={{ itemId: "i1", quantity: "5" }}
        leadDays={7}
        onUseLeadDays={onUse}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/planning:delivery.alertLateDays/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onUse).toHaveBeenCalledWith(12);
  });

  it("stays quiet when the days are enough or none are typed", async () => {
    const { rerender } = render(
      <LeadTimeAlert
        workspaceId="ws"
        query={{ itemId: "i1", quantity: "5" }}
        leadDays={12}
        onUseLeadDays={vi.fn()}
      />,
    );
    await waitFor(() => expect(m.asked.length).toBeGreaterThan(0));
    expect(screen.queryByText(/alertLateDays/)).toBeNull();
    rerender(
      <LeadTimeAlert
        workspaceId="ws"
        query={{ itemId: "i1", quantity: "5" }}
        leadDays={undefined}
        onUseLeadDays={vi.fn()}
      />,
    );
    expect(screen.queryByText(/alertLateDays/)).toBeNull();
  });
});
