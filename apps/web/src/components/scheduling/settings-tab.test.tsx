import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HolidayList,
  ScheduleSettings,
  WorkingCalendars,
} from "@/fetchers/scheduling/calendars";
import { SettingsTab } from "./settings-tab";

const mocks = vi.hoisted(() => ({
  getCalendars: vi.fn(),
  getHolidays: vi.fn(),
  getScheduleSettings: vi.fn(),
  updateWorkspaceHours: vi.fn(),
  updateSiteCalendar: vi.fn(),
  putHoliday: vi.fn(),
  deleteHoliday: vi.fn(),
  updateScheduleSettings: vi.fn(),
  admin: true,
  apps: ["scheduling"],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/fetchers/scheduling/calendars", () => mocks);
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canManageWorkspace: () => mocks.admin }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => mocks.apps.includes(key),
  }),
}));

const settings: ScheduleSettings = {
  staffingRequired: false,
  skillsRequired: false,
  waitForMaterial: false,
  autoPlan: true,
};
const calendars: WorkingCalendars = {
  workspace: {
    timeZone: "Europe/Berlin",
    workingDays: [1, 2, 3, 4, 5],
    dayStart: "08:00",
    dayEnd: "17:00",
  },
  sites: [
    {
      id: "s1",
      name: "North",
      timeZone: "Europe/Berlin",
      workingDays: null,
      dayStart: null,
      dayEnd: null,
      staffingRequired: null,
      shifts: [],
    },
    {
      id: "s2",
      name: "South",
      timeZone: "Europe/Berlin",
      workingDays: null,
      dayStart: null,
      dayEnd: null,
      staffingRequired: true,
      shifts: [{ id: "e", name: "Early" }],
    },
  ],
  workCenters: [
    {
      id: "c1",
      name: "Saw",
      site: { id: "s1", name: "North" },
      hoursFrom: "workspace",
      hours: [
        {
          name: null,
          start: "08:00",
          end: "17:00",
          breakMinutes: 0,
          days: [1, 2, 3, 4, 5],
        },
      ],
      weekMinutes: 2700,
    },
  ],
};
const holidays: HolidayList = {
  holidays: [
    { day: "2020-01-01", name: "Long ago", site: null },
    { day: "2090-01-01", name: "New Year", site: null },
    { day: "2090-05-01", name: "", site: { id: "s1", name: "North" } },
  ],
};

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SettingsTab workspaceId="w1" search={{}} onSearchChange={() => {}} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  mocks.admin = true;
  mocks.apps = ["scheduling"];
  mocks.getCalendars.mockResolvedValue(calendars);
  mocks.getHolidays.mockResolvedValue(holidays);
  mocks.getScheduleSettings.mockResolvedValue(settings);
  mocks.updateWorkspaceHours.mockResolvedValue(calendars);
  mocks.updateSiteCalendar.mockResolvedValue(calendars);
  mocks.putHoliday.mockResolvedValue(holidays);
  mocks.deleteHoliday.mockResolvedValue(holidays);
  mocks.updateScheduleSettings.mockResolvedValue(settings);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the scheduling settings", () => {
  it("saves the workspace's days at once and its hours when the field is left", async () => {
    show();
    const days = await screen.findByRole("group", {
      name: "scheduling:settings.hours.days",
    });
    fireEvent.click(within(days).getByRole("button", { name: "Saturday" }));
    await waitFor(() =>
      expect(mocks.updateWorkspaceHours).toHaveBeenCalledWith("w1", {
        workingDays: [1, 2, 3, 4, 5, 6],
      }),
    );
    const from = screen.getByLabelText("scheduling:settings.hours.from");
    fireEvent.change(from, { target: { value: "06:30" } });
    expect(mocks.updateWorkspaceHours).toHaveBeenCalledTimes(1);
    fireEvent.blur(from);
    await waitFor(() =>
      expect(mocks.updateWorkspaceHours).toHaveBeenLastCalledWith("w1", {
        dayStart: "06:30",
      }),
    );
  });

  it("gives a site hours of its own, unless its shifts do", async () => {
    show();
    const own = await screen.findAllByRole("switch", {
      name: "scheduling:settings.sites.own",
    });
    // The second site has a shift, so there is nothing to set.
    expect(own).toHaveLength(1);
    expect(screen.getByText(/byShifts.*Early/)).toBeTruthy();
    fireEvent.click(own[0] as HTMLElement);
    await waitFor(() =>
      expect(mocks.updateSiteCalendar).toHaveBeenCalledWith("w1", "s1", {
        workingDays: [1, 2, 3, 4, 5],
        dayStart: "08:00",
        dayEnd: "17:00",
      }),
    );
  });

  it("names holidays, with a standard text for those without a name", async () => {
    show();
    expect(await screen.findByText("New Year")).toBeTruthy();
    expect(
      screen.getByText("scheduling:settings.holidays.unnamed"),
    ).toBeTruthy();
    expect(screen.queryByText("Long ago")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: /holidays.showPast {"count":1}/ }),
    );
    expect(screen.getByText("Long ago")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /holidays.remove .*unnamed/ }),
    );
    await waitFor(() =>
      expect(mocks.deleteHoliday).toHaveBeenCalledWith("w1", {
        day: "2090-05-01",
        siteId: "s1",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /holidays.rename .*New Year/ }),
    );
    const name = screen.getByLabelText("scheduling:settings.holidays.name");
    fireEvent.change(name, { target: { value: "First day" } });
    fireEvent.click(
      screen.getByRole("button", { name: "scheduling:settings.holidays.save" }),
    );
    await waitFor(() =>
      expect(mocks.putHoliday).toHaveBeenCalledWith("w1", {
        day: "2090-01-01",
        name: "First day",
        siteId: null,
      }),
    );
  });

  it("offers only the rules whose app is on", async () => {
    mocks.apps = ["scheduling", "people"];
    show();
    const skills = await screen.findByRole("switch", {
      name: "scheduling:settings.plan.skills",
    });
    expect(
      screen.queryByRole("switch", {
        name: "scheduling:settings.plan.material",
      }),
    ).toBeNull();
    fireEvent.click(skills);
    await waitFor(() =>
      expect(mocks.updateScheduleSettings).toHaveBeenCalledWith("w1", {
        skillsRequired: true,
      }),
    );
  });

  it("shows planners the rules without letting them change any", async () => {
    mocks.admin = false;
    show();
    const auto = await screen.findByRole("switch", {
      name: "scheduling:settings.plan.auto",
    });
    expect(
      auto.hasAttribute("data-disabled") || auto.hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText("scheduling:settings.plan.readOnly")).toBeTruthy();
  });

  it("offers to try again when the hours didn't load", async () => {
    mocks.getCalendars.mockRejectedValue(new Error("offline"));
    show();
    const alert = await screen.findByRole("alert");
    mocks.getCalendars.mockResolvedValue(calendars);
    fireEvent.click(within(alert).getByRole("button"));
    expect(await screen.findByText("Saw")).toBeTruthy();
  });
});
