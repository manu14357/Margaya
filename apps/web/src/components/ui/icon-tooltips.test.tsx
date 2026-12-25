import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IconTooltips, iconControl } from "./icon-tooltips";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const popup = () => document.querySelector("[data-slot=tooltip-popup]");

function hover(element: Element) {
  fireEvent(
    element,
    Object.assign(new Event("pointerover", { bubbles: true }), {
      pointerType: "mouse",
      buttons: 0,
    }),
  );
  act(() => {
    vi.advanceTimersByTime(600);
  });
}

describe("IconTooltips", () => {
  it("shows an icon button's label on hover and hides it on click", () => {
    render(
      <>
        <button type="button" aria-label="Edit supplier">
          <svg aria-hidden="true" />
        </button>
        <IconTooltips />
      </>,
    );
    const button = screen.getByRole("button", { name: "Edit supplier" });
    hover(button);
    expect(popup()).toHaveTextContent("Edit supplier");
    fireEvent.pointerDown(button);
    expect(popup()).toBeNull();
  });

  it("leaves controls that already explain themselves alone", () => {
    render(
      <>
        <button type="button" aria-label="Save the order">
          <svg aria-hidden="true" /> Save
        </button>
        <button type="button" aria-label="Pin" title="Pin this">
          <svg aria-hidden="true" />
        </button>
        <button type="button" aria-label="More" aria-expanded="true">
          <svg aria-hidden="true" />
        </button>
        <Tooltip>
          <TooltipTrigger
            render={<button type="button" aria-label="Bell" data-slot="own" />}
          />
          <TooltipContent>Notifications</TooltipContent>
        </Tooltip>
      </>,
    );
    for (const name of ["Save the order", "Pin", "More", "Bell"]) {
      expect(iconControl(screen.getByRole("button", { name }))).toBeNull();
    }
  });
});
