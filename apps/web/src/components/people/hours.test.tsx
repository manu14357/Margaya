import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntry, Clock } from "@/fetchers/people/attendance";
import type { TimeWeek } from "@/fetchers/people/time-weeks";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { AttendanceTab } from "./attendance-tab";
import { shiftEndAfter } from "./clock-card";
import { ClockPage } from "./clock-page";
import { WeeksTab } from "./weeks-tab";

// The clock, the attendance lists and the weeks as people use them: what a
// button sends, what is asked first, and what somebody without the right to
// decide is not offered.

const m = vi.hoisted(() => ({
  attendance: {
    getClock: vi.fn(),
    clockIn: vi.fn(),
    clockOut: vi.fn(),
    getAttendanceNow: vi.fn(),
    getAttendance: vi.fn(),
    getAttendanceWeek: vi.fn(),
    getAttendanceHistory: vi.fn(),
    addHours: vi.fn(),
    correctHours: vi.fn(),
    voidHours: vi.fn(),
    restoreHours: vi.fn(),
    reviewHours: vi.fn(),
    exportAttendance: vi.fn(),
    json: vi.fn(),
  },
  weeks: {
    getTimeWeek: vi.fn(),
    getTimeWeeks: vi.fn(),
    getWaitingWeeks: vi.fn(),
    submitTimeWeek: vi.fn(),
    approveTimeWeeks: vi.fn(),
    approveTimeWeek: vi.fn(),
    withdrawTimeWeek: vi.fn(),
    returnTimeWeek: vi.fn(),
    correctWeekEntry: vi.fn(),
  },
  readsAll: false,
  approves: false,
  onDevice: false,
  running: [] as { id: string }[],
  endShift: vi.fn(),
  saved: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/fetchers/people/attendance", () => m.attendance);
vi.mock("@/fetchers/people/time-weeks", () => m.weeks);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/lib/save-file", () => ({ saveFile: m.saved }));
vi.mock("@/lib/shared-device", async (original) => ({
  ...(await original<typeof import("@/lib/shared-device")>()),
  useSharedDeviceMode: () => m.onDevice,
}));
vi.mock("@/hooks/queries/people/use-people", () => ({
  useDepartments: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/search/use-global-search", () => ({
  default: () => ({ data: undefined, isError: false, isFetching: false }),
}));
vi.mock("@/components/costing/use-billable-option", () => ({
  useBillableOption: () => ({ shown: false, defaultBillable: false }),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/common/page-actions", () => ({
  PageActions: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children?: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => {
  const useAuth = () => ({ user: { id: "mia", name: "Mia" } });
  return { useAuth, default: useAuth };
});
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/queries/production/use-floor", () => ({
  useMyWork: () => ({ data: { running: m.running } }),
}));
vi.mock("@/hooks/mutations/production/use-floor-mutations", () => ({
  useEndShift: () => ({ mutate: m.endShift, isPending: false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadPeople: () => true,
    canReadAttendance: () => m.readsAll,
    canApproveTimeWeeks: () => m.approves,
    canUpdatePeople: () => true,
    canReportWorkOrders: () => true,
    isCheckingPermissions: false,
  }),
}));

const mia = { id: "mia", name: "Mia", image: null };
const ben = { id: "ben", name: "Ben", image: null };
const MONDAY = "2026-03-02";

const clock = (values: Partial<Clock> = {}): Clock =>
  ({
    enabled: true,
    serverNow: "2026-03-03T14:30:00.000Z",
    timeZone: "UTC",
    person: mia,
    shift: {
      name: "Early",
      startTime: "06:00",
      endTime: "14:00",
      breakMinutes: 30,
    },
    open: null,
    today: {
      day: "2026-03-03",
      seconds: 0,
      breakSeconds: 0,
      plannedSeconds: 27_000,
      entries: [],
    },
    week: { seconds: 0, plannedSeconds: 135_000, overtimeSeconds: 0 },
    ...values,
  }) as Clock;

const entry = (values: Partial<AttendanceEntry> = {}): AttendanceEntry =>
  ({
    id: "a1",
    person: ben,
    day: "2026-03-03",
    timeZone: "UTC",
    clockIn: "2026-03-03T06:00:30.000Z",
    clockOut: "2026-03-03T14:00:00.000Z",
    seconds: 28_770,
    note: null,
    forgotten: false,
    editedAt: null,
    editedBy: null,
    reviewedBy: null,
    needsReview: false,
    voided: false,
    mayChange: true,
    mayDecide: true,
    ...values,
  }) as AttendanceEntry;

const weekOf = (values: Partial<TimeWeek> = {}): TimeWeek =>
  ({
    person: mia,
    weekStart: MONDAY,
    today: "2026-03-06",
    timeZone: "UTC",
    signOff: true,
    attendanceOn: true,
    week: null,
    running: false,
    rows: [
      {
        task: {
          id: "t1",
          title: "Build the frame",
          number: 7,
          projectId: "p1",
          projectName: "Line one",
          projectSlug: "one",
          inTrash: false,
        },
        days: [0, 7200, 0, 0, 0, 0, 0],
        seconds: 7200,
        entries: [
          {
            id: "e1",
            day: "2026-03-03",
            startTime: "2026-03-03T08:00:00.000Z",
            endTime: "2026-03-03T10:00:00.000Z",
            seconds: 7200,
            description: "Welding",
            billable: false,
            correctsId: null,
            operationName: null,
          },
        ],
      },
    ],
    days: Array.from({ length: 7 }, (_, index) => ({
      day: `2026-03-0${index + 2}`,
      seconds: index === 1 ? 7200 : 0,
      attendanceSeconds: 0,
      plannedSeconds: 28_800,
      overtimeSeconds: 0,
      closed: false,
      away: null,
    })),
    seconds: 7200,
    attendanceSeconds: 0,
    plannedSeconds: 144_000,
    overtimeSeconds: 0,
    openQuestions: 0,
    history: [],
    may: {
      submit: true,
      withdraw: false,
      decide: false,
      reopen: false,
      correct: false,
    },
    ...values,
  }) as TimeWeek;

const signed = (
  status: "submitted" | "approved" | "returned",
  reason: string | null = null,
) =>
  ({
    id: "w1",
    status,
    minutes: 120,
    note: null,
    submittedAt: "2026-03-06T15:00:00.000Z",
    decidedAt: status === "submitted" ? null : "2026-03-06T16:00:00.000Z",
    decidedBy: status === "submitted" ? null : { id: "lee", name: "Lee" },
    reason,
  }) as TimeWeek["week"];

const show = (screenOf: ReactNode) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{screenOf}</QueryClientProvider>,
  );
};
const onSearchChange = vi.fn();
const tab = (
  Tab: typeof AttendanceTab | typeof WeeksTab,
  search: ModuleSearch = {},
) =>
  show(<Tab workspaceId="w" search={search} onSearchChange={onSearchChange} />);
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  for (const group of [m.attendance, m.weeks]) {
    for (const mock of Object.values(group)) mock.mockReset();
  }
  vi.clearAllMocks();
  Object.assign(m, {
    readsAll: false,
    approves: false,
    onDevice: false,
    running: [],
  });
  m.attendance.getClock.mockResolvedValue(clock());
  m.attendance.getAttendanceNow.mockResolvedValue({
    serverNow: "2026-03-03T14:30:00.000Z",
    people: [],
  });
  m.attendance.getAttendance.mockResolvedValue({
    from: MONDAY,
    to: "2026-03-08",
    entries: [],
    truncated: false,
  });
  m.weeks.getTimeWeek.mockResolvedValue(weekOf());
  m.weeks.getTimeWeeks.mockResolvedValue({
    weekStart: MONDAY,
    signOff: true,
    attendanceOn: true,
    people: [],
  });
  m.weeks.getWaitingWeeks.mockResolvedValue({ weeks: [] });
});
afterEach(cleanup);

describe("the clock", () => {
  const page = () => show(<ClockPage workspaceId="w" search={{}} />);

  it("clocks in without a time of its own, and shows since when", async () => {
    const opened = clock({
      open: { id: "a", clockIn: "2026-03-03T14:30:00.000Z", forgotten: false },
    });
    m.attendance.clockIn.mockResolvedValue(opened);
    page();
    m.attendance.getClock.mockResolvedValue(opened);
    fireEvent.click(await button("people:clock.clockIn"));
    await waitFor(() =>
      expect(m.attendance.clockIn).toHaveBeenCalledWith("w", {}),
    );
    expect(await button("people:clock.clockOut")).toBeTruthy();
    expect(screen.getByText(/people:clock.doneIn/)).toBeTruthy();
  });

  it("sends a note with clocking out", async () => {
    m.attendance.getClock.mockResolvedValue(
      clock({
        open: {
          id: "a",
          clockIn: "2026-03-03T06:00:00.000Z",
          forgotten: false,
        },
      }),
    );
    m.attendance.clockOut.mockResolvedValue(clock());
    page();
    fireEvent.click(await button("people:clock.addNote"));
    type("people:clock.note", " Left early ");
    fireEvent.click(await button("people:clock.clockOut"));
    await waitFor(() =>
      expect(m.attendance.clockOut).toHaveBeenCalledWith("w", {
        note: "Left early",
      }),
    );
  });

  it("asks when somebody left who forgot to clock out", async () => {
    m.attendance.getClock.mockResolvedValue(
      clock({
        serverNow: "2026-03-04T06:00:00.000Z",
        open: { id: "a", clockIn: "2026-03-03T06:05:00.000Z", forgotten: true },
      }),
    );
    m.attendance.clockIn.mockResolvedValue(clock());
    page();
    const save = await button("people:clock.forgot.saveAndIn");
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("people:clock.clockIn")).toBeNull();
    fireEvent.click(await button(/people:clock.forgot.shiftEnd/));
    fireEvent.click(save);
    await waitFor(() =>
      expect(m.attendance.clockIn).toHaveBeenCalledWith("w", {
        leftAt: "2026-03-03T14:00:00.000Z",
      }),
    );
  });

  it("says why a tap was refused and keeps what the person typed", async () => {
    m.attendance.clockIn.mockRejectedValue(
      new HttpError(409, "You never clocked out the last time."),
    );
    page();
    fireEvent.click(await button("people:clock.clockIn"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "You never clocked out the last time.",
    );
  });

  it("is closed where attendance is off, and has no way out on a device", async () => {
    m.onDevice = true;
    page();
    await button("people:clock.clockIn");
    expect(screen.queryByText("people:clock.allHours")).toBeNull();
    cleanup();
    m.attendance.getClock.mockResolvedValue(clock({ enabled: false }));
    page();
    expect(await screen.findByText("people:clock.off.title")).toBeTruthy();
    expect(screen.queryByText("people:clock.clockIn")).toBeNull();
    // The device has no settings page; an admin elsewhere gets the way there.
    expect(screen.queryByText("people:clock.off.action")).toBeNull();
    cleanup();
    m.onDevice = false;
    page();
    expect(await screen.findByText("people:clock.off.action")).toBeTruthy();
  });

  it("offers to stop work timers that run on after clocking out", async () => {
    m.running = [{ id: "op" }];
    m.endShift.mockImplementation((_text, { onSuccess }) => onSuccess());
    page();
    fireEvent.click(await button("people:clock.timers.stop"));
    expect(m.endShift).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("people:clock.timers.stop")).toBeNull();
  });

  it("finds the end of a shift after midnight", () => {
    const end = (clockIn: string, endTime: string) =>
      new Date(shiftEndAfter(clockIn, endTime, "UTC")).toISOString();
    expect(end("2026-03-03T21:50:00Z", "06:00")).toBe(
      "2026-03-04T06:00:00.000Z",
    );
    expect(end("2026-03-03T05:50:00Z", "14:00")).toBe(
      "2026-03-03T14:00:00.000Z",
    );
  });
});

describe("attendance", () => {
  it("shows a plain member their own days and no way to other people", async () => {
    m.attendance.getAttendance.mockResolvedValue({
      from: MONDAY,
      to: "2026-03-08",
      entries: [entry({ person: mia, mayDecide: false })],
      truncated: false,
    });
    tab(AttendanceTab, { from: "2026-03-04" });
    expect(await screen.findByTestId("attendance-row")).toBeTruthy();
    expect(m.attendance.getAttendance).toHaveBeenCalledWith("w", {
      from: MONDAY,
      to: "2026-03-08",
    });
    expect(screen.queryByText("people:attendance.views.now")).toBeNull();
    fireEvent.click(
      within(screen.getByTestId("attendance-row")).getByRole("button", {
        name: "common:actions.moreActions",
      }),
    );
    expect(
      await screen.findByText("people:attendance.actions.correct"),
    ).toBeTruthy();
    expect(screen.queryByText("people:attendance.actions.void")).toBeNull();
  });

  it("groups who is in now, the forgotten first", async () => {
    m.readsAll = true;
    const row = (person: typeof mia, state: string) => ({
      person,
      state,
      since: state === "expected" ? null : "2026-03-03T06:00:00.000Z",
      lastOut: null,
      seconds: 0,
      timeZone: "UTC",
      shift: null,
    });
    m.attendance.getAttendanceNow.mockResolvedValue({
      serverNow: "2026-03-03T14:30:00.000Z",
      people: [row(mia, "expected"), row(ben, "forgotten")],
    });
    tab(AttendanceTab);
    const heads = await screen.findAllByRole("heading");
    expect(heads.map((head) => head.textContent)).toEqual([
      "people:attendance.state.forgotten1",
      "people:attendance.state.expected1",
    ]);
  });

  it("corrects only what was changed, with a reason", async () => {
    m.readsAll = true;
    m.attendance.getAttendance.mockResolvedValue({
      from: MONDAY,
      to: "2026-03-08",
      entries: [entry()],
      truncated: false,
    });
    m.attendance.correctHours.mockResolvedValue({ id: "a1" });
    tab(AttendanceTab, { view: "days", from: MONDAY });
    fireEvent.click(
      within(await screen.findByTestId("attendance-row")).getByRole("button", {
        name: "common:actions.moreActions",
      }),
    );
    fireEvent.click(
      await screen.findByText("people:attendance.actions.correct"),
    );
    const save = await button("people:hours.save");
    type("people:attendance.columns.out", "2026-03-03T15:00");
    expect((save as HTMLButtonElement).disabled).toBe(true);
    type("people:hours.reason", "Stayed longer");
    fireEvent.click(save);
    await waitFor(() =>
      expect(m.attendance.correctHours).toHaveBeenCalledWith("w", "a1", {
        clockOut: "2026-03-03T15:00:00.000Z",
        reason: "Stayed longer",
      }),
    );
  });

  it("looks at everything that waits at once", async () => {
    m.readsAll = true;
    m.attendance.getAttendance.mockResolvedValue({
      from: MONDAY,
      to: "2026-03-08",
      entries: [
        entry({ id: "a1", needsReview: true }),
        entry({ id: "a2", needsReview: true }),
        // Still open: nothing to agree with yet.
        entry({ id: "a3", needsReview: true, forgotten: true, clockOut: null }),
      ],
      truncated: false,
    });
    m.attendance.reviewHours.mockResolvedValue({ reviewed: ["a1", "a2"] });
    tab(AttendanceTab, { view: "review" });
    fireEvent.click(await button("people:attendance.actions.reviewAll"));
    await waitFor(() =>
      expect(m.attendance.reviewHours).toHaveBeenCalledWith("w", ["a1", "a2"]),
    );
  });
});

describe("weeks", () => {
  it("hands the own week in with a note", async () => {
    m.weeks.submitTimeWeek.mockResolvedValue({ id: "w1" });
    tab(WeeksTab, { from: MONDAY });
    expect(await screen.findByText("Build the frame")).toBeTruthy();
    expect(screen.queryByText("people:weeks.views.waiting")).toBeNull();
    fireEvent.click(await button("people:weeks.actions.submit"));
    fireEvent.change(await screen.findByLabelText("people:weeks.submit.note"), {
      target: { value: "Friday off" },
    });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "people:weeks.actions.submit",
      }),
    );
    await waitFor(() =>
      expect(m.weeks.submitTimeWeek).toHaveBeenCalledWith("w", {
        weekStart: MONDAY,
        note: "Friday off",
      }),
    );
  });

  it("offers no change of time while the week is signed", async () => {
    m.weeks.getTimeWeek.mockResolvedValue(
      weekOf({
        week: signed("approved"),
        may: {
          submit: false,
          withdraw: false,
          decide: false,
          reopen: false,
          correct: false,
        },
      }),
    );
    tab(WeeksTab, { from: MONDAY });
    fireEvent.click(await button(/Build the frame/));
    expect(await screen.findByText("Welding")).toBeTruthy();
    for (const action of ["add", "edit", "submit", "correct"]) {
      expect(screen.queryByText(`people:weeks.actions.${action}`)).toBeNull();
    }
    expect(screen.getByText("people:weeks.status.approved")).toBeTruthy();
  });

  it("tells why a week came back", async () => {
    m.weeks.getTimeWeek.mockResolvedValue(
      weekOf({ week: signed("returned", "Tuesday is missing") }),
    );
    tab(WeeksTab, { from: MONDAY });
    expect(await screen.findByText(/Tuesday is missing/)).toBeTruthy();
    expect(await button("people:weeks.actions.submitAgain")).toBeTruthy();
  });

  it("corrects an approved entry from what it comes to now", async () => {
    m.approves = true;
    const base = weekOf();
    const [row] = base.rows;
    const [first] = row?.entries ?? [];
    if (!row || !first) throw new Error("row");
    m.weeks.getTimeWeek.mockResolvedValue(
      weekOf({
        person: ben,
        week: signed("approved"),
        rows: [
          {
            ...row,
            entries: [
              first,
              {
                ...first,
                id: "c1",
                correctsId: "e1",
                seconds: -1800,
                description: "Lunch",
              },
            ],
          },
        ],
        may: {
          submit: false,
          withdraw: false,
          decide: false,
          reopen: true,
          correct: true,
        },
      }),
    );
    m.weeks.correctWeekEntry.mockResolvedValue({});
    tab(WeeksTab, { view: "everyone", userId: "ben", from: MONDAY });
    fireEvent.click(await button(/Build the frame/));
    expect(await screen.findByText("Lunch")).toBeTruthy();
    fireEvent.click(await button("people:weeks.actions.correct"));
    const field = (await screen.findByLabelText(
      "people:weeks.correct.hours",
    )) as HTMLInputElement;
    expect(field.value).toBe("1h 30m");
    type("people:weeks.correct.hours", "1h");
    type("people:hours.reason", "Was shorter");
    fireEvent.click(await button("people:hours.save"));
    await waitFor(() =>
      expect(m.weeks.correctWeekEntry).toHaveBeenCalledWith(
        { workspaceId: "w", timeEntryId: "e1" },
        { seconds: 3600, reason: "Was shorter" },
      ),
    );
  });

  it("approves the chosen weeks together and says which stayed", async () => {
    m.approves = true;
    const waits = (id: string, person: typeof mia) => ({
      person,
      weekStart: MONDAY,
      week: { ...signed("submitted"), id },
      attendanceSeconds: 0,
      plannedSeconds: 144_000,
      overtimeSeconds: 0,
      openQuestions: 0,
    });
    m.weeks.getWaitingWeeks.mockResolvedValue({
      weeks: [waits("w1", ben), waits("w2", { ...ben, id: "x", name: "Xe" })],
    });
    m.weeks.approveTimeWeeks.mockResolvedValue({
      results: [
        { weekId: "w1", approved: true, message: null },
        { weekId: "w2", approved: false, message: "This week isn't handed in" },
      ],
    });
    tab(WeeksTab, { view: "waiting" });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "people:weeks.selectAll" }),
    );
    fireEvent.click(await button("people:weeks.actions.approveSelected"));
    await waitFor(() =>
      expect(m.weeks.approveTimeWeeks).toHaveBeenCalledWith("w", ["w1", "w2"]),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Xe: This week isn't handed in",
    );
  });

  it("sends a week back only with a reason", async () => {
    m.approves = true;
    m.weeks.getTimeWeek.mockResolvedValue(
      weekOf({
        person: ben,
        week: signed("submitted"),
        may: {
          submit: false,
          withdraw: false,
          decide: true,
          reopen: false,
          correct: false,
        },
      }),
    );
    m.weeks.returnTimeWeek.mockResolvedValue({ id: "w1" });
    tab(WeeksTab, { userId: "ben", from: MONDAY });
    fireEvent.click(await button("people:weeks.actions.return"));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", {
      name: "people:weeks.actions.return",
    });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    type("people:hours.reason", "Friday is missing");
    fireEvent.click(send);
    await waitFor(() =>
      expect(m.weeks.returnTimeWeek).toHaveBeenCalledWith(
        { workspaceId: "w", weekId: "w1" },
        "submitted",
        "Friday is missing",
      ),
    );
  });
});
