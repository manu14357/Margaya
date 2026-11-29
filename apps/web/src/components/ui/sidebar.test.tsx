import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { panelRowActionClass } from "@/components/context-panel/panel-primitives";
import { SidebarMenuButton } from "./sidebar";

afterEach(() => cleanup());

describe("SidebarMenuButton on touch screens", () => {
  it("is 44px tall at every size, even when the caller sets its own height", () => {
    render(
      <>
        <SidebarMenuButton>Default</SidebarMenuButton>
        <SidebarMenuButton size="sm">Small</SidebarMenuButton>
        <SidebarMenuButton className="h-7 ps-7">Section</SidebarMenuButton>
      </>,
    );
    for (const name of ["Default", "Small", "Section"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "pointer-coarse:h-11",
      );
    }
    expect(screen.getByRole("button", { name: "Section" })).toHaveClass("h-7");
  });
});

describe("panelRowActionClass", () => {
  it("hides the row action until hover only for a mouse", () => {
    const classes = panelRowActionClass.split(" ");
    expect(classes).toContain("md:pointer-fine:opacity-0");
    expect(classes).not.toContain("md:opacity-0");
    expect(classes).toContain("pointer-coarse:after:-inset-[11px]");
  });
});
