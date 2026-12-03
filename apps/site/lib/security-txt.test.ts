import { describe, expect, it } from "vitest";
import { SECURITY_TXT_PATH, securityTxt } from "./security-txt";

const builtAt = new Date("2026-03-01T10:20:30.456Z");
const fields = (text: string) =>
  Object.fromEntries(
    text
      .trimEnd()
      .split("\n")
      .map((line) => {
        const at = line.indexOf(": ");
        return [line.slice(0, at), line.slice(at + 2)];
      }),
  );

describe("the website's security.txt", () => {
  it("has the fields RFC 9116 requires, once each", () => {
    const text = securityTxt(builtAt);
    const names = text
      .trimEnd()
      .split("\n")
      .map((line) => line.split(": ")[0]);
    expect(names).toEqual([
      "Contact",
      "Expires",
      "Preferred-Languages",
      "Canonical",
      "Policy",
    ]);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("sends reports to private vulnerability reporting, not to a mailbox", () => {
    const { Contact, Policy } = fields(securityTxt(builtAt));
    expect(Contact).toBe(
      "https://github.com/manu14357/Margaya/security/advisories/new",
    );
    expect(Policy).toBe(
      "https://github.com/manu14357/Margaya/blob/main/SECURITY.md",
    );
    expect(securityTxt(builtAt)).not.toContain("mailto:");
  });

  it("expires less than a year after the build", () => {
    const { Expires } = fields(securityTxt(builtAt));
    expect(Expires).toBe("2027-02-28T10:20:30Z");
    const days =
      (new Date(Expires).getTime() - builtAt.getTime()) / (24 * 60 * 60_000);
    expect(days).toBeGreaterThan(300);
    expect(days).toBeLessThan(365);
  });

  it("names its own address under the site's base path", () => {
    // The tests build for https://example.github.io/Margaya.
    expect(fields(securityTxt(builtAt)).Canonical).toBe(
      `https://example.github.io/Margaya${SECURITY_TXT_PATH}`,
    );
  });
});
