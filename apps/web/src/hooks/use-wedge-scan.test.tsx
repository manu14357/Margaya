import { cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isScannerClaimed } from "@/lib/scan/claim";
import { SCAN_TARGET_ATTRIBUTE, useWedgeScan } from "./use-wedge-scan";

/** Keys with their own times, as a scanner or a person sends them. */
function type(target: Element, keys: string[], gap: number, from = 1_000) {
  let at = from;
  for (const key of keys) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "timeStamp", { value: at });
    // A real browser then types the character into the field.
    if (target.dispatchEvent(event) && key.length === 1) {
      const field = target as HTMLInputElement;
      if ("value" in field) {
        field.value += key;
      }
    }
    at += gap;
  }
}
const code = (text: string) => [...text, "Enter"];

function Page({
  onScan,
  onRestore,
  active = true,
}: {
  onScan: (code: string) => void;
  onRestore?: (text: string) => void;
  active?: boolean;
}) {
  const [mounted] = useState(true);
  useWedgeScan({ active: active && mounted, onScan, onRestore });
  return (
    <>
      <input aria-label="quantity" defaultValue="12" />
      <span {...{ [SCAN_TARGET_ATTRIBUTE]: "" }}>
        <input aria-label="code" />
      </span>
    </>
  );
}

afterEach(cleanup);

describe("useWedgeScan", () => {
  it("hears a scan with nothing focused, and not a person typing", () => {
    const onScan = vi.fn();
    render(<Page onScan={onScan} />);
    type(document.body, code("BIN-A1"), 5);
    expect(onScan).toHaveBeenCalledExactlyOnceWith("BIN-A1");
    type(document.body, code("BIN-A2"), 180, 9_000);
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it("gives back the number a scan typed into, before it reports the code", () => {
    const calls: string[] = [];
    render(
      <Page
        onScan={(text) => calls.push(`scan ${text}`)}
        onRestore={(text) => calls.push(`restore ${text}`)}
      />,
    );
    type(screen.getByLabelText("quantity"), code("10045"), 5);
    expect(calls).toEqual(["restore 12", "scan 10045"]);
  });

  it("leaves the scan field to its own form", () => {
    const onScan = vi.fn();
    render(<Page onScan={onScan} />);
    type(screen.getByLabelText("code"), code("BIN-A1"), 5);
    expect(onScan).not.toHaveBeenCalled();
  });

  it("keeps the scanner for itself while it listens", () => {
    const { rerender, unmount } = render(<Page onScan={vi.fn()} />);
    expect(isScannerClaimed()).toBe(true);
    rerender(<Page onScan={vi.fn()} active={false} />);
    expect(isScannerClaimed()).toBe(false);
    rerender(<Page onScan={vi.fn()} />);
    unmount();
    expect(isScannerClaimed()).toBe(false);
  });
});
