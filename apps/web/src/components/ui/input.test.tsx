import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Input } from "./input";

afterEach(() => cleanup());

describe("Input on touch screens", () => {
  it("is at least 44px tall, even when the caller sets a smaller height", () => {
    render(
      <Input
        aria-label="Search"
        size="sm"
        className="h-7.5 [&_[data-slot=input]]:h-7"
      />,
    );
    const input = screen.getByRole("textbox", { name: "Search" });
    // min-height outranks the caller's height; the border makes up the rest.
    expect(input).toHaveClass("pointer-coarse:min-h-[42px]");
    expect(input.closest("[data-slot=input-control]")).toHaveClass(
      "pointer-coarse:min-h-11",
      "h-7.5",
    );
  });
});
