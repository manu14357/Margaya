import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ViewTabs } from "./view-tabs";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

const tabs = ["Backlog", "Board", "List", "Calendar", "Analytics"].map(
  (name) => ({ value: name.toLowerCase(), label: name, onSelect: vi.fn() }),
);

function scrollerOf(root: HTMLElement) {
  const element = root.querySelector<HTMLElement>(
    '[data-slot="view-tabs-scroller"]',
  );
  if (!element) throw new Error("no scroller");
  return element;
}

// jsdom has no layout: give the row a 200px window onto 600px of tabs.
function overflowing(scroller: HTMLElement) {
  Object.defineProperty(scroller, "clientWidth", { value: 200 });
  Object.defineProperty(scroller, "scrollWidth", { value: 600 });
}

describe("ViewTabs", () => {
  it("scrolls the row sideways with a mouse wheel when the tabs overflow", () => {
    render(<ViewTabs tabs={tabs} value="board" label="Views" />);
    const scroller = scrollerOf(document.body);
    overflowing(scroller);

    fireEvent.wheel(scroller, { deltaY: 120, deltaX: 0 });
    expect(scroller.scrollLeft).toBe(120);

    // A sideways gesture (touchpad) is left to the browser.
    fireEvent.wheel(scroller, { deltaY: 2, deltaX: 40 });
    expect(scroller.scrollLeft).toBe(120);
  });

  it("stays still under two fingers moving up or down on a touchpad", () => {
    render(<ViewTabs tabs={tabs} value="board" label="Views" />);
    const scroller = scrollerOf(document.body);
    overflowing(scroller);
    const turn = (deltaY: number, wheelDeltaY: number) => {
      const event = new WheelEvent("wheel", { deltaY, bubbles: true });
      Object.defineProperty(event, "wheelDeltaY", { value: wheelDeltaY });
      fireEvent(scroller, event);
    };

    turn(13, -39);
    expect(scroller.scrollLeft).toBe(0);
    // One notch of a wheel, at 150% display scaling.
    turn(66, -120);
    expect(scroller.scrollLeft).toBe(66);
  });

  it("brings the selected tab into view when it starts off screen", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.slot === "view-tabs-scroller")
          return { left: 0, right: 200, width: 200 } as DOMRect;
        if (this.textContent === "Analytics")
          return { left: 480, right: 570, width: 90 } as DOMRect;
        return { left: 0, right: 0, width: 0 } as DOMRect;
      });

    // The section tabs arrive after the first render (features load).
    const { rerender } = render(
      <ViewTabs tabs={tabs.slice(0, 2)} value="analytics" label="Views" />,
    );
    expect(scrollerOf(document.body).scrollLeft).toBe(0);
    rerender(<ViewTabs tabs={tabs} value="analytics" label="Views" />);

    // Its end (570) lines up with the row's end (200), with 16px to spare.
    expect(scrollerOf(document.body).scrollLeft).toBe(386);
    rect.mockRestore();
  });

  it("moves the tabs that do not fit into More, keeping the selected one", () => {
    // Each tab is 100px wide; the row has room for 300px.
    const width = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.viewTab) return 100;
        if (this.dataset.slot === "view-tabs-more") return 60;
        return 0;
      });
    const client = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.dataset.slot === "view-tabs-scroller" ? 300 : 0;
      });

    render(<ViewTabs tabs={tabs} value="analytics" label="Views" />);

    // Analytics (selected) and Backlog stay; the rest wait in More.
    const shown = screen
      .getAllByRole("tab")
      .filter((tab) => !tab.closest(".hidden"))
      .map((tab) => tab.textContent);
    expect(shown).toEqual(["Backlog", "Analytics"]);
    const more = screen.getByRole("button", {
      name: "navigation:shell.moreTabs",
    });
    expect(more).toHaveAttribute("title", "navigation:shell.moreTabs");

    fireEvent.click(more);
    const items = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    expect(items).toEqual(["Board", "List", "Calendar"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "List" }));
    expect(tabs[2].onSelect).toHaveBeenCalled();

    width.mockRestore();
    client.mockRestore();
  });

  it("names the window after the open tab of a page made of tabs", () => {
    const { rerender } = render(
      <ViewTabs tabs={tabs} value="list" label="Views" pageTitle="Work" />,
    );
    expect(document.title).toBe("List · Work · Margaya");
    rerender(
      <ViewTabs tabs={tabs} value="board" label="Views" pageTitle="Work" />,
    );
    expect(document.title).toBe("Board · Work · Margaya");
    rerender(
      <ViewTabs tabs={tabs} value="board" label="Views" pageTitle="Board" />,
    );
    expect(document.title).toBe("Board · Margaya");
  });

  it("shows every tab and no More when they fit", () => {
    render(<ViewTabs tabs={tabs} value="board" label="Views" />);
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(
      screen.queryByRole("button", { name: "navigation:shell.moreTabs" }),
    ).toBeNull();
  });
});
