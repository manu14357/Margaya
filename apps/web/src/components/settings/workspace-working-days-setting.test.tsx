import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WorkspaceWorkingDaysSetting from "./workspace-working-days-setting";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  settings: {
    workingDays: [1, 2, 3, 4, 5],
    holidays: ["2027-01-01"],
  } as { workingDays: number[]; holidays: string[] } | undefined,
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
vi.mock("@/hooks/queries/workspace/use-workspace-settings", () => ({
  default: () => ({ data: mocks.settings, isError: false }),
}));
vi.mock("@/hooks/mutations/workspace/use-update-workspace-settings", () => ({
  default: () => ({ mutateAsync: mocks.save, isPending: false }),
}));

const show = (canEdit = true) =>
  render(<WorkspaceWorkingDaysSetting workspaceId="w1" canEdit={canEdit} />);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.settings = { workingDays: [1, 2, 3, 4, 5], holidays: ["2027-01-01"] };
});

describe("WorkspaceWorkingDaysSetting", () => {
  it("shows the working days as pressed and saves a toggled day", async () => {
    mocks.save.mockResolvedValue({});
    show();
    expect(
      screen
        .getByRole("button", { name: "Monday" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const saturday = screen.getByRole("button", { name: "Saturday" });
    expect(saturday.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(saturday);
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        workspaceId: "w1",
        workingDays: [1, 2, 3, 4, 5, 6],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Monday" }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenLastCalledWith({
        workspaceId: "w1",
        workingDays: [2, 3, 4, 5],
      }),
    );
  });

  it("keeps the last working day", () => {
    mocks.settings = { workingDays: [3], holidays: [] };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Wednesday" }));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByText("settings:workingDays.noHolidays")).toBeTruthy();
  });

  it("adds a holiday in date order and removes one", async () => {
    mocks.save.mockResolvedValue({});
    show();
    const add = screen.getByRole("button", {
      name: "settings:workingDays.addHoliday",
    });
    expect(add.hasAttribute("disabled")).toBe(true);

    fireEvent.change(
      screen.getByLabelText("settings:workingDays.holidayDate"),
      { target: { value: "2026-12-25" } },
    );
    fireEvent.click(add);
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        workspaceId: "w1",
        holidays: ["2026-12-25", "2027-01-01"],
      }),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: 'settings:workingDays.removeHoliday {"date":"Jan 1, 2027"}',
      }),
    );
    await waitFor(() =>
      expect(mocks.save).toHaveBeenLastCalledWith({
        workspaceId: "w1",
        holidays: [],
      }),
    );
  });

  it("is read-only without the settings permission", () => {
    show(false);
    expect(
      screen.getByRole("button", { name: "Monday" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: "settings:workingDays.addHoliday" }),
    ).toBeNull();
    expect(screen.getByText("Jan 1, 2027")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /removeHoliday/ })).toBeNull();
  });
});
