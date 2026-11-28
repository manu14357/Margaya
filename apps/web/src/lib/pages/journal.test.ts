import { describe, expect, it } from "vitest";
import {
  isOwnJournalEntry,
  journalEntriesByDay,
  parseJournalDay,
  shiftJournalDay,
  todayJournalDay,
  withoutJournalBranches,
} from "./journal";

describe("journal days", () => {
  it("uses the local calendar day for today", () => {
    expect(todayJournalDay(new Date(2026, 10, 27, 23, 30))).toBe("2026-11-27");
  });

  it("moves across month and year ends", () => {
    expect(shiftJournalDay("2026-11-30", 1)).toBe("2026-12-01");
    expect(shiftJournalDay("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftJournalDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftJournalDay("not a day", 1)).toBeNull();
  });

  it("parses only real days from search params", () => {
    expect(parseJournalDay("2026-11-27")).toBe("2026-11-27");
    expect(parseJournalDay("2026-02-30")).toBeUndefined();
    expect(parseJournalDay(20261127)).toBeUndefined();
  });

  it("indexes only the reader's entries, first one per day", () => {
    const pages = [
      { id: "a", ownerId: "u1", journalDate: "2026-11-27" },
      { id: "b", ownerId: "u1", journalDate: "2026-11-27" },
      { id: "c", ownerId: "u2", journalDate: "2026-11-27" },
      { id: "d", ownerId: "u1", journalDate: null },
    ];
    const byDay = journalEntriesByDay(pages, "u1");
    expect([...byDay.entries()].map(([day, page]) => [day, page.id])).toEqual([
      ["2026-11-27", "a"],
    ]);
    expect(isOwnJournalEntry(pages[2], "u1")).toBe(false);
    expect(isOwnJournalEntry(pages[0], undefined)).toBe(false);
  });
});

describe("withoutJournalBranches", () => {
  it("drops top-level entries and their sub-pages from the tree", () => {
    const pages = [
      { id: "doc", parentId: null },
      { id: "day", parentId: null, journalDate: "2026-11-27" },
      { id: "under-day", parentId: "day" },
      { id: "deep", parentId: "under-day" },
      { id: "moved", parentId: "doc", journalDate: "2026-11-26" },
    ];
    expect(withoutJournalBranches(pages).map((page) => page.id)).toEqual([
      "doc",
      "moved",
    ]);
  });
});
