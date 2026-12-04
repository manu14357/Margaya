import { describe, expect, it, vi } from "vitest";
import { presetFieldsOf, presetLabels } from "./intake-form-presets";

vi.mock("@/lib/generate-link", () => ({
  generateLink: (path = "") => `https://margaya.example${path}`,
}));

describe("intake form presets", () => {
  it("keeps the form's order and only fields on the form", () => {
    const fields = presetFieldsOf(
      [
        {
          id: "a",
          name: "Area",
          type: "dropdown",
          options: '["Line 1","Line 2"]',
        },
        { id: "b", name: "Machine", type: "text", options: null },
        { id: "c", name: "Hidden", type: "text" },
      ],
      ["b", "a", "gone"],
    );
    expect(fields).toEqual([
      { id: "b", name: "Machine", type: "text", options: null },
      {
        id: "a",
        name: "Area",
        type: "dropdown",
        options: ["Line 1", "Line 2"],
      },
    ]);
  });

  it("reads dropdown options given as an array and ignores bad ones", () => {
    const [array] = presetFieldsOf(
      [{ id: "a", name: "A", type: "dropdown", options: ["x", 3, "y"] }],
      ["a"],
    );
    expect(array?.options).toEqual(["x", "y"]);
    const [broken] = presetFieldsOf(
      [{ id: "a", name: "A", type: "dropdown", options: "{not json" }],
      ["a"],
    );
    expect(broken?.options).toBeNull();
  });

  it("puts the plain form first, then one label per prefilled link", () => {
    expect(
      presetLabels("/request-form/t", "Report a problem", [
        { id: "p1", name: "Press 4", path: "/request-form/t?preset=p1" },
      ]),
    ).toEqual([
      {
        id: "form",
        url: "https://margaya.example/request-form/t",
        title: "Report a problem",
      },
      {
        id: "p1",
        url: "https://margaya.example/request-form/t?preset=p1",
        title: "Press 4",
      },
    ]);
  });
});
