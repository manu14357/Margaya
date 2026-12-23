import { describe, expect, it } from "vitest";
import {
  paperForTimeZone,
  toPdfPaper,
  workspacePaperSize,
} from "../../../apps/api/src/pdf/paper";

// The paper a workspace prints on: its own choice, else what its time zone's
// country uses, else (UTC) nothing, so each document follows its reader.

describe("paperForTimeZone", () => {
  it.each([
    ["America/New_York", "letter"],
    ["America/Indiana/Indianapolis", "letter"],
    ["America/Toronto", "letter"],
    ["America/Mexico_City", "letter"],
    ["America/Bogota", "letter"],
    ["Pacific/Honolulu", "letter"],
    ["Asia/Manila", "letter"],
    ["America/Sao_Paulo", "a4"],
    ["America/Argentina/Buenos_Aires", "a4"],
    ["America/Montevideo", "a4"],
    ["Europe/Berlin", "a4"],
    ["Asia/Kolkata", "a4"],
    ["Australia/Sydney", "a4"],
  ])("%s prints on %s", (zone, paper) => {
    expect(paperForTimeZone(zone)).toBe(paper);
  });

  it("has no answer for UTC or no zone", () => {
    for (const zone of ["UTC", "Etc/GMT+3", "", "  ", null, undefined]) {
      expect(paperForTimeZone(zone)).toBeNull();
    }
  });
});

describe("workspacePaperSize", () => {
  it("prefers the workspace's own choice", () => {
    expect(
      workspacePaperSize({ paperSize: "a4", timeZone: "America/Chicago" }),
    ).toBe("a4");
    expect(
      workspacePaperSize({ paperSize: "letter", timeZone: "Europe/Paris" }),
    ).toBe("letter");
  });

  it("falls back to the zone, and ignores unknown values", () => {
    expect(
      workspacePaperSize({ paperSize: null, timeZone: "America/Chicago" }),
    ).toBe("letter");
    expect(
      workspacePaperSize({ paperSize: "legal", timeZone: "Europe/Paris" }),
    ).toBe("a4");
    expect(workspacePaperSize({ paperSize: null, timeZone: "UTC" })).toBeNull();
  });

  it("names the paper the PDF engine knows", () => {
    expect(toPdfPaper("a4")).toBe("A4");
    expect(toPdfPaper("letter")).toBe("LETTER");
    expect(toPdfPaper(null)).toBeNull();
  });
});
