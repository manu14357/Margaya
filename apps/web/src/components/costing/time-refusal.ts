import type { TFunction } from "i18next";
import { HttpError } from "@/lib/http-error";

/** How the API begins when hours were handed in or approved (time-week/guard). */
const WEEK_REFUSAL = /^This week is /;
/** Limits of somebody else's time (time-entry/others-time). */
const PERSON_BUSY = /^This person already has time/;
const MACHINE_BUSY = /^The machine already has time/;
const OTHERS_FUTURE = /^Time you change for somebody else can't be/;
const OTHERS_LONG = /^Time you change for somebody else can be at most/;

/**
 * Our sentence for a refused time entry: 409 when its week is signed, the
 * project is on hold or somebody else's time would overlap, 422 when the day
 * is locked for costing. Null for anything else, so the caller keeps its own
 * message.
 */
export function timeRefusalMessage(
  t: TFunction,
  error: unknown,
): string | null {
  if (!(error instanceof HttpError)) return null;
  if (error.status === 400) {
    if (OTHERS_FUTURE.test(error.message)) {
      return t("tasks:timeTracking.othersFuture");
    }
    return OTHERS_LONG.test(error.message)
      ? t("tasks:timeTracking.othersTooLong")
      : null;
  }
  if (error.status === 409) {
    if (PERSON_BUSY.test(error.message)) {
      return t("production:orders.earlier.overlaps");
    }
    if (MACHINE_BUSY.test(error.message)) {
      return t("production:orders.earlier.machineOverlaps");
    }
    return WEEK_REFUSAL.test(error.message)
      ? t("people:weeks.timeRefused")
      : t("costing:hold.timeRefused");
  }
  if (error.status === 422) return t("costing:lock.timeRefused");
  return null;
}
