import type { Active, Over } from "@dnd-kit/core";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDndAccessibility } from "./use-dnd-accessibility";

const t = vi.hoisted(
  () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join("/")}` : key,
);
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t }) }));

afterEach(cleanup);

const active = { id: "k7x2" } as Active;
const over = (id: string, sortable?: { index: number; items: string[] }) =>
  ({ id, data: { current: sortable ? { sortable } : {} } }) as unknown as Over;

describe("useDndAccessibility", () => {
  it("says names or positions, never ids", () => {
    const names: Record<string, string> = { k7x2: "Photo shoot", c1: "Done" };
    const { result } = renderHook(() =>
      useDndAccessibility({ nameOf: (id) => names[id] }),
    );
    const said = result.current.announcements;
    expect(said?.onDragStart({ active })).toBe(
      "common:dnd.pickedUp Photo shoot",
    );
    expect(said?.onDragEnd({ active, over: over("c1") })).toBe(
      "common:dnd.droppedAt Photo shoot/Done",
    );
    expect(
      said?.onDragOver({
        active,
        over: over("x9", { index: 1, items: ["a", "x9", "b"] }),
      }),
    ).toBe("common:dnd.over Photo shoot/common:dnd.position 2/3");
    expect(said?.onDragOver({ active, over: over("k7x2") })).toBeUndefined();
    expect(said?.onDragEnd({ active, over: over("x9") })).toBe(
      "common:dnd.dropped Photo shoot",
    );
  });

  it("asks nobody to press Space where only a pointer works", () => {
    const { result } = renderHook(() =>
      useDndAccessibility({ keyboard: false }),
    );
    expect(result.current.screenReaderInstructions?.draggable).toBe("");
    expect(
      result.current.announcements?.onDragStart({ active }),
    ).toBeUndefined();
  });
});
