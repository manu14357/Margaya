import { describe, expect, it } from "vitest";
import { TIMEZONE_ALIASES } from "../../../apps/api/src/utils/timezone-aliases";
import {
  isValidTimezone,
  normalizeTimezone,
  resolveTimezone,
} from "../../../apps/api/src/utils/zoned-date";

describe("time zone names", () => {
  it("answers the current name of a zone browsers still report by its old one", () => {
    expect(resolveTimezone("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(resolveTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(normalizeTimezone("europe/kiev")).toBe("Europe/Kyiv");
    expect(normalizeTimezone("utc")).toBe("UTC");
    expect(resolveTimezone("Mars/Base")).toBe("UTC");
  });

  it("maps every old name to a zone that is not itself an old name", () => {
    for (const [old, current] of Object.entries(TIMEZONE_ALIASES)) {
      expect(isValidTimezone(current), old).toBe(true);
      expect(TIMEZONE_ALIASES[current], old).toBeUndefined();
    }
  });

  it("leaves no zone this runtime lists under an old name", () => {
    for (const zone of Intl.supportedValuesOf("timeZone")) {
      expect(TIMEZONE_ALIASES[normalizeTimezone(zone)], zone).toBeUndefined();
    }
  });
});
