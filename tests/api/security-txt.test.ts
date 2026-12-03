import { afterEach, describe, expect, it, vi } from "vitest";
import {
  operatorSecurityContacts,
  PROJECT_SECURITY_CONTACT,
  PROJECT_SECURITY_POLICY,
  securityTxt,
  securityTxtRoutes,
} from "../../apps/api/src/security-txt";

const now = new Date("2026-03-01T10:20:30.456Z");

/** The file as [field, value] pairs, in order. */
function fieldsOf(text: string) {
  return text
    .trimEnd()
    .split("\n")
    .map((line) => {
      const at = line.indexOf(": ");
      return [line.slice(0, at), line.slice(at + 2)];
    });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("securityTxt", () => {
  it("sends reports to the project's private reporting by default", () => {
    expect(fieldsOf(securityTxt(now))).toEqual([
      [
        "Contact",
        "https://github.com/manu14357/Margaya/security/advisories/new",
      ],
      ["Expires", "2026-08-28T00:00:00Z"],
      ["Preferred-Languages", "en"],
      ["Policy", "https://github.com/manu14357/Margaya/blob/main/SECURITY.md"],
    ]);
    expect(PROJECT_SECURITY_CONTACT).toMatch(/^https:\/\//);
    expect(PROJECT_SECURITY_POLICY).toMatch(/^https:\/\//);
    expect(securityTxt(now)).not.toContain("mailto:");
    expect(securityTxt(now).endsWith("\n")).toBe(true);
  });

  it("always expires in the future, and in less than a year", () => {
    for (const at of [
      now,
      new Date("2031-12-31T23:59:59.999Z"),
      new Date("2040-02-29T00:00:00.000Z"),
    ]) {
      const expires = fieldsOf(securityTxt(at)).find(
        ([name]) => name === "Expires",
      )?.[1];
      expect(expires).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
      const days =
        (new Date(expires as string).getTime() - at.getTime()) / 86_400_000;
      expect(days).toBeGreaterThan(178);
      expect(days).toBeLessThanOrEqual(180);
    }
  });

  it("uses the operator's contacts instead, without the project's policy", () => {
    const text = securityTxt(
      now,
      " mailto:security@example.org , https://example.org/report ",
    );
    expect(fieldsOf(text)).toEqual([
      ["Contact", "mailto:security@example.org"],
      ["Contact", "https://example.org/report"],
      ["Expires", "2026-08-28T00:00:00Z"],
      ["Preferred-Languages", "en"],
    ]);
  });

  it("falls back to the project when the setting holds no usable address", () => {
    for (const value of [
      "",
      "   ",
      "security@example.org",
      "http://example.org/report",
      "javascript:alert(1)",
      ",,",
    ]) {
      expect(securityTxt(now, value)).toBe(securityTxt(now));
    }
  });
});

describe("operatorSecurityContacts", () => {
  it("keeps https, mailto and tel addresses in order", () => {
    expect(
      operatorSecurityContacts(
        "tel:+1-201-555-0123,ftp://x.test,mailto:a@b.test,https://b.test/s",
      ),
    ).toEqual(["tel:+1-201-555-0123", "mailto:a@b.test", "https://b.test/s"]);
  });

  it("never lets a value add a line to the file", () => {
    const text = securityTxt(
      now,
      "https://example.org/report\nPolicy: https://evil.test/\r\nContact: mailto:x@evil.test",
    );
    expect(text.trimEnd().split("\n")).toHaveLength(3);
    expect(fieldsOf(text).filter(([name]) => name === "Policy")).toEqual([]);
    expect(fieldsOf(text).filter(([name]) => name === "Contact")).toHaveLength(
      1,
    );
  });
});

describe("GET /.well-known/security.txt", () => {
  it("answers plain text to anyone, with no sign-in", async () => {
    const response = await securityTxtRoutes().request(
      "/.well-known/security.txt",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=UTF-8",
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    const fields = fieldsOf(await response.text());
    expect(fields.map(([name]) => name)).toEqual([
      "Contact",
      "Expires",
      "Preferred-Languages",
      "Policy",
    ]);
    const expires = new Date(fields[1]?.[1] as string).getTime();
    expect(expires).toBeGreaterThan(Date.now() + 178 * 86_400_000);
  });

  it("reads MARGAYA_SECURITY_CONTACT on each request", async () => {
    vi.stubEnv("MARGAYA_SECURITY_CONTACT", "mailto:security@example.org");
    const response = await securityTxtRoutes().request(
      "/.well-known/security.txt",
    );
    expect(fieldsOf(await response.text())[0]).toEqual([
      "Contact",
      "mailto:security@example.org",
    ]);
  });

  it("serves nothing else under /.well-known", async () => {
    const response = await securityTxtRoutes().request(
      "/.well-known/other.txt",
    );
    expect(response.status).toBe(404);
  });
});
