import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskRecurrencePopover from "./task-recurrence-popover";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  canUpdateTasks: true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateTasks: () => mocks.canUpdateTasks,
  }),
}));
vi.mock(
  "@/hooks/mutations/task-recurrence/use-task-recurrence-mutations",
  () => ({
    useSetTaskRecurrence: () => ({
      mutateAsync: mocks.save,
      isPending: false,
    }),
    useRemoveTaskRecurrence: () => ({
      mutateAsync: mocks.remove,
      isPending: false,
    }),
  }),
);

// Tuesday 2026-10-13 is October's 2nd Tuesday.
const task = {
  id: "t1",
  projectId: "p1",
  dueDate: "2026-10-13T09:00:00.000Z",
  startDate: null,
} as unknown as Task;

const monthly = {
  frequency: "monthly",
  interval: 1,
  weekdays: [],
  monthDay: 13,
  trigger: "completion",
  anchorDate: "2026-10-13",
  endDate: null,
  maxOccurrences: null,
};

function open(rule: Record<string, unknown> | null = monthly) {
  render(
    <TaskRecurrencePopover task={task} rule={rule as never}>
      <button type="button">Repeat</button>
    </TaskRecurrencePopover>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repeat" }));
}

const savedBody = () => mocks.save.mock.calls[0]?.[0]?.body;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.canUpdateTasks = true;
});

describe("TaskRecurrencePopover", () => {
  it("saves a day of the month with both options off by default", async () => {
    mocks.save.mockResolvedValue({});
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "tasks:recurrence.save" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(savedBody()).toMatchObject({
      frequency: "monthly",
      monthDay: 13,
      skipNonWorkingDays: false,
      resetSubtasks: false,
    });
    expect(savedBody()).not.toHaveProperty("monthWeek");
  });

  it("saves a weekday of the month taken from the task's date", async () => {
    mocks.save.mockResolvedValue({});
    open();
    fireEvent.click(
      await screen.findByRole("radio", {
        name: "tasks:recurrence.monthMode.weekday",
      }),
    );
    // The summary follows the choice.
    expect(
      await screen.findByText(/^tasks:recurrence\.summary\.monthlyNth /),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:recurrence.save" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(savedBody()).toMatchObject({ monthWeek: 2, monthWeekday: 2 });
    expect(savedBody()).not.toHaveProperty("monthDay");
  });

  it("saves the two options when they are ticked", async () => {
    mocks.save.mockResolvedValue({});
    open();
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "tasks:recurrence.skipNonWorkingDays.label",
      }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "tasks:recurrence.resetSubtasks.label",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:recurrence.save" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(savedBody()).toMatchObject({
      skipNonWorkingDays: true,
      resetSubtasks: true,
    });
  });

  it("opens on the saved weekday of the month and options", async () => {
    mocks.save.mockResolvedValue({});
    open({
      ...monthly,
      monthDay: null,
      monthWeek: -1,
      monthWeekday: 5,
      skipNonWorkingDays: true,
      resetSubtasks: true,
    });
    const weekday = await screen.findByRole("radio", {
      name: "tasks:recurrence.monthMode.weekday",
    });
    expect(weekday.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByRole("checkbox", {
          name: "tasks:recurrence.skipNonWorkingDays.label",
        })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:recurrence.save" }),
    );
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(savedBody()).toMatchObject({
      monthWeek: -1,
      monthWeekday: 5,
      skipNonWorkingDays: true,
      resetSubtasks: true,
    });
  });

  it("shows only its trigger without task:update", () => {
    mocks.canUpdateTasks = false;
    open();
    expect(screen.queryByText("tasks:recurrence.title")).toBeNull();
  });
});
