import { describe, expect, it } from "vitest";
import { profileProblem } from "../../../apps/api/src/utils/check-profile";

describe("profileProblem", () => {
  it.each([
    {},
    { name: "שלום 😀" },
    { image: null },
    { image: "/api/user/avatar/abc" },
    { image: "https://example.com/api/user/avatar/abc" },
    { locale: "pt-BR" },
    { locale: null },
  ])("accepts %j", (details) => expect(profileProblem(details)).toBeNull());

  it.each([
    { name: "" },
    { name: "   " },
    { name: "x".repeat(101) },
    { name: "a\nb" },
    { image: "javascript:alert(1)" },
    { image: "x".repeat(3000) },
    { image: "//evil.example/x.png" },
    { locale: "" },
    { locale: "x".repeat(500) },
  ])("refuses %j", (details) =>
    expect(profileProblem(details)).toEqual(expect.any(String)),
  );
});
