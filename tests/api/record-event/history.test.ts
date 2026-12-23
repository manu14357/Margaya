import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const {
  decodeHistoryCursor,
  diffFields,
  encodeHistoryCursor,
  meaningfulChanges,
  recordEvent,
} = await import("../../../apps/api/src/record-event/service");

describe("record history", () => {
  it("diffs only changed fields and skips bookkeeping", () => {
    const before = { title: "Leak", status: "open", updatedAt: new Date(1) };
    const after = { title: "Leak", status: "closed", updatedAt: new Date(2) };
    expect(diffFields(before, after)).toEqual({
      status: { from: "open", to: "closed" },
    });
  });

  it("compares dates and objects by value", () => {
    expect(
      diffFields(
        { due: new Date("2026-01-01"), tags: ["a"] },
        { due: new Date("2026-01-01"), tags: ["a"] },
      ),
    ).toEqual({});
  });

  it("drops bookkeeping fields from given changes", () => {
    expect(
      meaningfulChanges({
        updatedAt: { from: 1, to: 2 },
        title: { from: "a", to: "b" },
      }),
    ).toEqual({ title: { from: "a", to: "b" } });
    expect(meaningfulChanges(null)).toEqual({});
  });

  it("skips an update with nothing meaningful and writes the rest", async () => {
    const values = vi.fn();
    const tx = { insert: () => ({ values }) } as never;
    const base = {
      workspaceId: "ws1",
      recordType: "quality_issue",
      recordId: "r1",
      actorId: "u1",
    };
    expect(
      await recordEvent(tx, {
        ...base,
        action: "updated",
        changes: { updatedAt: { from: 1, to: 2 } },
      }),
    ).toBe(false);
    expect(values).not.toHaveBeenCalled();
    expect(await recordEvent(tx, { ...base, action: "created" })).toBe(true);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ action: "created", changes: {} }),
    );
  });

  it("round-trips the page cursor and refuses junk", () => {
    const cursor = { createdAt: new Date("2026-12-09T10:00:00Z"), id: "e1" };
    expect(decodeHistoryCursor(encodeHistoryCursor(cursor))).toEqual(cursor);
    expect(decodeHistoryCursor("not-a-cursor")).toBeNull();
  });
});
