import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { KbdSequence } from "./kbd";

afterEach(cleanup);

const text = (keys: string[], description?: string) =>
  render(<KbdSequence keys={keys} description={description} />).container
    .textContent;

describe("KbdSequence", () => {
  it("joins keys held together, not keys pressed in turn", () => {
    expect(text(["Ctrl", "k"])).toBe("Ctrl+k");
    expect(text(["⌘", "Shift", "c"])).toBe("⌘+Shift+c");
    expect(text(["g", "h"])).toBe("gh");
  });

  it("shows what the shortcut does", () => {
    expect(text(["n", "o"], "Open notifications")).toBe("Open notificationsno");
  });
});
