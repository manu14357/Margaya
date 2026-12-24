import { afterEach, describe, expect, it } from "vitest";
import type { FloorCard, FloorOperation } from "@/fetchers/production/floor";
import {
  learnServerTime,
  movedCards,
  piecesLeft,
  readFloorView,
  readStation,
  rememberFloorView,
  rememberStation,
  resetServerTimeForTests,
  serverNow,
  withPause,
  withReport,
  withStart,
} from "./production-floor";

const START = Date.parse("2026-12-11T08:00:00.000Z");

afterEach(() => {
  resetServerTimeForTests();
  localStorage.clear();
  sessionStorage.clear();
});

describe("the server's clock", () => {
  it("stamps a tap with it, whatever the tablet's clock says", () => {
    // The tablet is an hour behind.
    const tablet = START - 3_600_000;
    learnServerTime(new Date(START).toISOString(), tablet);
    expect(serverNow(tablet + 5_000)).toBe("2026-12-11T08:00:05.000Z");
  });

  it("keeps the freshest answer, and learns a clock that was set", () => {
    learnServerTime(new Date(START).toISOString(), START);
    // This one took two seconds to arrive: no reason to go back in time.
    learnServerTime(new Date(START).toISOString(), START + 2_000);
    expect(serverNow(START)).toBe(new Date(START).toISOString());
    learnServerTime(new Date(START).toISOString(), START + 3_600_000);
    expect(serverNow(START + 3_600_000)).toBe(new Date(START).toISOString());
    learnServerTime("not a time", 0);
    expect(serverNow(START + 3_600_000)).toBe(new Date(START).toISOString());
  });
});

describe("the station", () => {
  it("is remembered per workspace", () => {
    rememberStation("w1", "saw");
    expect(readStation("w1")).toBe("saw");
    expect(readStation("w2")).toBeNull();
    rememberStation("w1", null);
    expect(readStation("w1")).toBeNull();
  });
});

describe("the floor view", () => {
  it("is remembered per workspace, for this tab only", () => {
    rememberFloorView("w1", "station");
    expect(readFloorView("w1")).toBe("station");
    expect(readFloorView("w2")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});

describe("what a waiting action shows", () => {
  const operation = {
    status: "ready",
    running: [
      {
        id: "t1",
        kind: "labour",
        mine: false,
        user: { id: "u2", name: "Ben" },
      },
    ],
    targetQuantity: "10",
    goodQuantity: "2.5",
    scrappedQuantity: "0",
    reworkedQuantity: "0",
    shortQuantity: "7.5",
    finishProblems: [{ code: "finish_short" }, { code: "steps_open" }],
  } as unknown as FloorOperation;

  it("adds my timer next to the others', and takes it away again", () => {
    const me = { id: "u1", name: "Mia" };
    const started = withStart(operation, "labour", me, "2026-12-11T08:00:00Z");
    expect(started.status).toBe("in_progress");
    expect(started.running.map((timer) => timer.mine)).toEqual([false, true]);
    // Setup, then work: one person has one timer.
    const again = withStart(started, "setup", me, "2026-12-11T08:10:00Z");
    expect(again.running.map((timer) => timer.kind)).toEqual([
      "labour",
      "setup",
    ]);
    const machine = withStart(again, "machine", me, "2026-12-11T08:10:00Z");
    expect(machine.running.at(-1)).toMatchObject({ mine: false, user: null });
    const paused = withPause(withPause(machine, "machine"));
    expect(paused.running.map((timer) => timer.id)).toEqual(["t1"]);
    expect(paused.status).toBe("in_progress");
    expect(withPause({ ...started, running: [] }).status).toBe("paused");
  });

  it("counts pieces exactly, and drops what they settle", () => {
    const some = withReport(operation, "good", "0.1");
    expect(some.goodQuantity).toBe("2.6");
    expect(some.finishProblems).toHaveLength(2);
    const all = withReport(operation, "good", "7.5");
    expect(all.shortQuantity).toBe("0");
    expect(all.finishProblems.map(({ code }) => code)).toEqual(["steps_open"]);
    expect(withReport(operation, "scrap", "1")).toMatchObject({
      goodQuantity: "2.5",
      scrappedQuantity: "1",
    });
    const reported = (good: string, scrapped = "0", reworked = "0") => ({
      targetQuantity: "24",
      goodQuantity: good,
      scrappedQuantity: scrapped,
      reworkedQuantity: reworked,
    });
    expect(piecesLeft(reported("26"))).toBe("0");
    expect(piecesLeft(reported("11", "2"))).toBe("11");
    expect(piecesLeft(reported("11", "2", "1.5"))).toBe("9.5");
  });
});

describe("movedCards", () => {
  const cards = ["a", "b", "c"].map((id) => ({
    id,
    ranked: false,
    workCenter: { id: "saw", name: "Saw" },
  })) as unknown as FloorCard[];
  const ids = (moved: FloorCard[]) => moved.map(({ id }) => id).join("");

  it("puts a card where it was dropped", () => {
    expect(ids(movedCards(cards, "c", undefined, "first"))).toBe("cab");
    expect(ids(movedCards(cards, "a", undefined, "last"))).toBe("bca");
    expect(ids(movedCards(cards, "a", undefined, { after: "b" }))).toBe("bac");
    expect(ids(movedCards(cards, "c", undefined, { before: "b" }))).toBe("acb");
    expect(ids(movedCards(cards, "x", undefined, "first"))).toBe("abc");
  });

  it("changes the work center, and leaves the automatic place to the server", () => {
    const [a] = movedCards(cards, "a", null, undefined);
    expect(a).toMatchObject({ workCenter: null, ranked: false });
    const ranked = movedCards(cards, "b", undefined, { before: "a" });
    expect(ranked[0]?.ranked).toBe(true);
    expect(ids(movedCards(ranked, "b", undefined, "auto"))).toBe("bac");
  });
});
