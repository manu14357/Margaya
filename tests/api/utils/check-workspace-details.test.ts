import { describe, expect, it } from "vitest";
import { checkWorkspaceDetails } from "../../../apps/api/src/utils/check-workspace-details";

describe("checkWorkspaceDetails", () => {
  it.each([
    {},
    { name: "שלום" },
    { slug: "acme-2", description: "", logo: "" },
    { slug: "ש" },
    { logo: "https://example.com/logo.png" },
    { logo: "data:image/png;base64,AAAA" },
    { description: null, logo: null },
  ])("accepts %j", (details) => {
    expect(checkWorkspaceDetails(details)).toEqual({ ok: true });
  });

  it.each([
    { name: "   " },
    { name: "x".repeat(101) },
    { slug: "a b" },
    { slug: "../x" },
    { slug: "x".repeat(101) },
    { description: "x".repeat(2001) },
    { logo: "javascript:alert(1)" },
    { logo: "nope" },
    { logo: "data:text/html;base64,AAAA" },
  ])("refuses %j", (details) => {
    expect(checkWorkspaceDetails(details).ok).toBe(false);
  });
});
