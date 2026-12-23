import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedDateInput } from "./quality-ui";

afterEach(cleanup);

const setup = (value: string | null = "2026-12-10") => {
  const onSave = vi.fn();
  render(
    <label htmlFor="due">
      Due
      <SavedDateInput id="due" value={value} onSave={onSave} />
    </label>,
  );
  return { onSave, input: screen.getByLabelText("Due") as HTMLInputElement };
};

describe("a saved date", () => {
  it("is saved once, when the field is left", () => {
    const { onSave, input } = setup();
    for (const value of ["0002-12-10", "0202-12-10", "2027-12-10"]) {
      fireEvent.change(input, { target: { value } });
    }
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onSave.mock.calls).toEqual([["2027-12-10"]]);
  });

  it("goes back to the saved date when it is not a usable one", () => {
    const { onSave, input } = setup();
    fireEvent.change(input, { target: { value: "0002-12-10" } });
    fireEvent.blur(input);
    expect(onSave).not.toHaveBeenCalled();
    expect(input.value).toBe("2026-12-10");
  });

  it("can be cleared", () => {
    const { onSave, input } = setup();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onSave).toHaveBeenCalledWith(null);
  });
});
