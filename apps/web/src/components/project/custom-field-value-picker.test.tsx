import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomFieldValuePicker, {
  pickerStaysOpen,
} from "./custom-field-value-picker";

vi.mock("@/hooks/queries/project/use-project-audience", () => ({
  default: (projectId: string | null | undefined) => ({
    data: projectId
      ? [
          { id: "u1", name: "Ada", image: null },
          { id: "u2", name: "Grace", image: null },
        ]
      : undefined,
  }),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CustomFieldValuePicker", () => {
  it("loads the calendar for a date field and picks a day", async () => {
    // Loaded on demand in the app; on a busy machine the first import takes
    // longer than findByRole waits.
    await import("@/components/ui/calendar");
    // The calendar opens on the current month.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 1));
    const onSelect = vi.fn();
    render(
      <CustomFieldValuePicker
        field={{ type: "date", required: false, options: null }}
        value="2026-03-10"
        onSelect={onSelect}
      />,
    );

    // The calendar loads on demand.
    await screen.findByRole("grid");
    fireEvent.click(screen.getByRole("button", { name: /March 12/ }));
    expect(onSelect).toHaveBeenCalledWith("2026-03-12");

    fireEvent.click(screen.getByText("tasks:customFieldValue.clear"));
    expect(onSelect).toHaveBeenLastCalledWith("");
  });

  it("toggles several options and keeps them in option order", () => {
    const onSelect = vi.fn();
    const field = {
      type: "multi_select",
      required: false,
      options: ["Red", "Green", "Blue"],
    };
    const { rerender } = render(
      <CustomFieldValuePicker field={field} value="" onSelect={onSelect} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(onSelect).toHaveBeenLastCalledWith('["Blue"]');

    rerender(
      <CustomFieldValuePicker
        field={field}
        value='["Blue","Gone"]'
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // An option removed from the field stays listed so it can be taken off.
    expect(
      screen.getByRole("button", {
        name: "tasks:customFieldValue.removedOption",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Red" }));
    expect(onSelect).toHaveBeenLastCalledWith('["Red","Blue","Gone"]');
    fireEvent.click(screen.getByText("tasks:customFieldValue.clear"));
    expect(onSelect).toHaveBeenLastCalledWith("");
    expect(pickerStaysOpen("multi_select")).toBe(true);
    expect(pickerStaysOpen("dropdown")).toBe(false);
  });

  it("offers the project's people and keeps a former member removable", () => {
    const onSelect = vi.fn();
    render(
      <CustomFieldValuePicker
        field={{ type: "person", required: false, options: null }}
        value='["u2","left"]'
        projectId="p1"
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("button", { name: "Ada" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Grace" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "tasks:customFieldValue.formerMember",
      }),
    );
    expect(onSelect).toHaveBeenLastCalledWith('["u2"]');
    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(onSelect).toHaveBeenLastCalledWith('["u2","left","u1"]');
    expect(pickerStaysOpen("person")).toBe(true);
  });

  it("picks a day and a time, then applies them as one instant", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 1));
    const onSelect = vi.fn();
    render(
      <CustomFieldValuePicker
        field={{ type: "datetime", required: true, options: null }}
        value=""
        onSelect={onSelect}
      />,
    );
    await screen.findByRole("grid");
    const apply = screen.getByRole("button", {
      name: "tasks:customFieldValue.apply",
    });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /March 12/ }));
    fireEvent.change(screen.getByLabelText("tasks:customFieldValue.time"), {
      target: { value: "16:45" },
    });
    fireEvent.click(apply);
    expect(onSelect).toHaveBeenCalledWith(
      new Date(2026, 2, 12, 16, 45).toISOString(),
    );
    // Required: no clear button.
    expect(screen.queryByText("tasks:customFieldValue.clear")).toBeNull();
  });
});
