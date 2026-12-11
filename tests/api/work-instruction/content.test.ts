import { describe, expect, it } from "vitest";
import {
  checkAnswer,
  cleanCheck,
  cleanContent,
  cleanVideoUrl,
  mediaKind,
} from "../../../apps/api/src/work-instruction/content";
import { printableText } from "../../../apps/api/src/work-instruction/pdf";
import { markdownToJson } from "../../../packages/editor-schema/src";

const check = (patch: Partial<Parameters<typeof cleanCheck>[0]>) =>
  cleanCheck({
    checkKind: null,
    checkLabel: null,
    min: null,
    max: null,
    unit: null,
    options: [],
    ...patch,
  });

describe("a step's text", () => {
  it("keeps what the editor can write", () => {
    const text = "Use the **newest** drawing.\n\n- Gloves\n- Glasses";
    expect(cleanContent(text)).toBe(text);
    expect(cleanContent("  \n ")).toBe("");
  });

  it("lets no tag, handler or script address through as markup", () => {
    const text = cleanContent(
      '<img src=x onerror="alert(1)"><script>alert(2)</script> [go](javascript:alert(3))',
    );
    expect(text).not.toMatch(/(?<!\\)<(?:script|img)/i);
    // The words stay, without the link.
    expect(text).toMatch(/ go$/);
    expect(JSON.stringify(markdownToJson(text))).not.toContain('"link"');
    expect(
      JSON.stringify(markdownToJson(cleanContent("[go](https://a.test)"))),
    ).toContain('"link"');
  });

  it("prints with its list marks", () => {
    expect(printableText("Start\n\n1. One\n2. Two\n   - Deep")).toBe(
      "Start\n1. One\n2. Two\n   • Deep",
    );
  });
});

describe("a step's video", () => {
  it("takes a web address only", () => {
    expect(cleanVideoUrl(" https://vimeo.com/1234 ")).toBe(
      "https://vimeo.com/1234",
    );
    expect(cleanVideoUrl("")).toBeNull();
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///etc/passwd",
      "https://user:secret@example.com/clip.mp4",
    ]) {
      expect(() => cleanVideoUrl(bad), bad).toThrow();
    }
  });

  it("knows pictures and clips by their type", () => {
    expect(mediaKind("image/png")).toBe("image");
    expect(mediaKind("video/mp4")).toBe("video");
    expect(mediaKind("model/stl")).toBe("file");
  });
});

describe("a step's check", () => {
  it("drops the fields its kind has no use for", () => {
    expect(
      check({ checkLabel: "x", min: "1", unit: "mm", options: ["a"] }),
    ).toEqual({
      checkKind: null,
      checkLabel: null,
      min: null,
      max: null,
      unit: null,
      options: [],
    });
    expect(
      check({ checkKind: "list", options: [" A ", "B", "A", ""], min: "1" }),
    ).toMatchObject({ options: ["A", "B"], min: null });
  });

  it("refuses limits the wrong way round and a list of one", () => {
    expect(() => check({ checkKind: "number", min: "5", max: "4" })).toThrow();
    expect(() => check({ checkKind: "number", min: "five" })).toThrow();
    expect(() => check({ checkKind: "list", options: ["A", "A"] })).toThrow();
  });
});

describe("an answer", () => {
  const number = check({ checkKind: "number", min: "0.1", max: "0.3" });

  it("keeps a number exact and says whether it fits", () => {
    expect(checkAnswer(number, { value: "0.30" })).toEqual({
      answer: { value: "0.30" },
      passed: true,
    });
    expect(checkAnswer(number, { value: 0.31 }).passed).toBe(false);
    expect(
      checkAnswer(check({ checkKind: "number" }), { value: "9" }).passed,
    ).toBeNull();
  });

  it("has to be of the kind the step asks for", () => {
    for (const [step, value] of [
      [check({ checkKind: "pass_fail" }), "yes"],
      [number, "tight"],
      [check({ checkKind: "text" }), "  "],
      [check({ checkKind: "list", options: ["A", "B"] }), "C"],
      [check({ checkKind: "photo" }), true],
    ] as const) {
      expect(() => checkAnswer(step, { value }), String(value)).toThrow();
    }
  });

  it("is only a confirmation without a check", () => {
    expect(checkAnswer(check({}), {})).toEqual({ answer: null, passed: null });
  });
});
