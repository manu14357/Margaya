import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitFields } from "./workspace-rule-canvas";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

afterEach(cleanup);

function setup(minutes: number) {
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = useState(minutes);
    return (
      <WaitFields
        minutes={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Host />);
  const box = screen.getByLabelText(
    "workspaceRules:canvas.waitFor",
  ) as HTMLInputElement;
  return { box, onChange };
}

const type = (box: HTMLInputElement, value: string) =>
  fireEvent.change(box, { target: { value } });

describe("WaitFields", () => {
  it("keeps the number and unit as typed, not turned into another unit", () => {
    const { box, onChange } = setup(60);
    expect(box.value).toBe("1");
    type(box, "24");
    // 24 hours is one day; the box still says 24.
    expect(onChange).toHaveBeenLastCalledWith(24 * 60);
    expect(box.value).toBe("24");
  });

  it("can be emptied to type another number, and never saves nonsense", () => {
    const { box, onChange } = setup(5 * 24 * 60);
    type(box, "");
    expect(box.value).toBe("");
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(onChange).not.toHaveBeenCalled();
    type(box, "31");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(box.value).toBe("5");
    type(box, "12");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(12 * 24 * 60);
  });
});
