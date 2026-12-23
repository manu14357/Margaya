import { describe, expect, it } from "vitest";
import {
  downtimeMinutes,
  downWindowOf,
} from "../../../apps/api/src/maintenance/downtime";

const at = (time: string) => new Date(`2026-12-07T${time}:00Z`);
const day = { from: at("00:00"), to: new Date("2026-12-08T00:00:00Z") };
const window = (workCenterId: string, start: string, end: string) => ({
  workCenterId,
  start: at(start),
  end: at(end),
});

describe("an order's down window", () => {
  const order = {
    createdAt: at("08:00"),
    actualStart: at("08:30"),
    actualEnd: at("10:00"),
    open: false,
  };

  it("runs from when it was raised to its actual end", () => {
    expect(downWindowOf(order, at("12:00"))).toEqual({
      start: at("08:00"),
      end: at("10:00"),
    });
  });

  it("starts earlier when the actual start was corrected back", () => {
    expect(
      downWindowOf({ ...order, actualStart: at("06:15") }, at("12:00"))?.start,
    ).toEqual(at("06:15"));
  });

  it("is still running while the order is open, and nothing without an end", () => {
    expect(
      downWindowOf({ ...order, actualEnd: null, open: true }, at("12:00"))?.end,
    ).toEqual(at("12:00"));
    expect(
      downWindowOf({ ...order, actualEnd: null, open: false }, at("12:00")),
    ).toBeNull();
  });
});

describe("downtime per work center", () => {
  it("counts overlapping and nested orders once", () => {
    const minutes = downtimeMinutes(
      [
        window("press", "08:00", "10:00"),
        window("press", "09:00", "09:30"),
        window("press", "09:30", "11:00"),
        window("press", "13:00", "13:20"),
        window("lathe", "08:00", "08:45"),
      ],
      day,
    );
    expect(minutes.get("press")).toBe(200);
    expect(minutes.get("lathe")).toBe(45);
  });

  it("clips to the period", () => {
    const long = {
      workCenterId: "press",
      start: new Date("2026-12-06T22:00:00Z"),
      end: at("01:30"),
    };
    expect(downtimeMinutes([long], day).get("press")).toBe(90);
    expect(
      downtimeMinutes([window("press", "02:00", "03:00")], {
        from: at("05:00"),
        to: at("06:00"),
      }).size,
    ).toBe(0);
  });
});
