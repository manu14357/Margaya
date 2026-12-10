import type { TFunction } from "i18next";
import { HttpError } from "@/lib/http-error";

/**
 * Our sentence for a refused time entry: 409 when the project is on hold,
 * 422 when the day is locked for costing. Null for anything else, so the
 * caller keeps its own message.
 */
export function timeRefusalMessage(
  t: TFunction,
  error: unknown,
): string | null {
  if (!(error instanceof HttpError)) return null;
  if (error.status === 409) return t("costing:hold.timeRefused");
  if (error.status === 422) return t("costing:lock.timeRefused");
  return null;
}
