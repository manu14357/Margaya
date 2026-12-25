import type { TFunction } from "i18next";
import { expect, it } from "vitest";
import { HttpError } from "@/lib/http-error";
import { timeRefusalMessage } from "./time-refusal";

const t = ((key: string) => key) as unknown as TFunction;
const said = (status: number, message: string) =>
  timeRefusalMessage(t, new HttpError(status, message));

// The sentences as the API begins them (time-week/guard, costing,
// time-entry/others-time).
it("says each refusal in the reader's language", () => {
  expect(said(409, "This week is approved, so its hours stay.")).toBe(
    "people:weeks.timeRefused",
  );
  expect(said(409, "Pumps is on hold, so it takes no new time.")).toBe(
    "costing:hold.timeRefused",
  );
  expect(said(409, "This person already has time recorded then.")).toBe(
    "production:orders.earlier.overlaps",
  );
  expect(said(409, "The machine already has time recorded then.")).toBe(
    "production:orders.earlier.machineOverlaps",
  );
  expect(
    said(400, "Time you change for somebody else can't be in the future."),
  ).toBe("tasks:timeTracking.othersFuture");
  expect(
    said(
      400,
      "Time you change for somebody else can be at most 24 hours long.",
    ),
  ).toBe("tasks:timeTracking.othersTooLong");
  expect(said(422, "The day is locked")).toBe("costing:lock.timeRefused");
  expect(said(400, "Start time cannot be after end time.")).toBeNull();
});
