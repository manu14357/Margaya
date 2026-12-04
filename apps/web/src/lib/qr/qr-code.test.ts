import { describe, expect, it, vi } from "vitest";
import { qrFileName, qrMatrix, qrPath, qrSvgMarkup } from "./qr-code";
import { qrLabelOf, qrTargetUrl } from "./targets";

vi.mock("@/lib/generate-link", () => ({
  generateLink: (path = "") => `https://margaya.example${path}`,
}));

describe("qr codes", () => {
  it("draws a square code with a quiet zone", () => {
    const matrix = qrMatrix("https://margaya.example/request-form/abc");
    expect(matrix.data).toHaveLength(matrix.size);
    for (const row of matrix.data) expect(row).toHaveLength(matrix.size);
    // The four-module margin is light on every side.
    expect(matrix.data[0]?.some(Boolean)).toBe(false);
    expect(matrix.data.every((row) => !row[0])).toBe(true);
    // The finder pattern starts right after the margin.
    expect(matrix.data[4]?.[4]).toBe(true);
  });

  it("turns runs of dark modules into single rectangles", () => {
    const path = qrPath({
      size: 3,
      data: [
        [true, true, false],
        [false, false, false],
        [false, true, false],
      ],
    });
    expect(path).toBe("M0 0h2v1h-2zM1 2h1v1h-1z");
  });

  it("writes a standalone black-on-white SVG", () => {
    const svg = qrSvgMarkup("hello", 256);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(
      true,
    );
    expect(svg).toContain('width="256"');
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain('fill="#000"');
    expect(svg).not.toContain("hello");
  });

  it("makes safe file names", () => {
    expect(qrFileName("Line 3 / Press #4", "png")).toBe("line-3-press-4.png");
    expect(qrFileName("Prüfstand", "svg")).toBe("prufstand.svg");
    expect(qrFileName("///", "svg")).toBe("qr-code.svg");
  });
});

describe("qr targets", () => {
  it("links forms and views on this server, tasks by their own URL", () => {
    expect(
      qrTargetUrl({
        kind: "intake-form",
        path: "/request-form/t?preset=p",
        title: "F",
      }),
    ).toBe("https://margaya.example/request-form/t?preset=p");
    expect(qrTargetUrl({ kind: "view", path: "/w/views/v", title: "V" })).toBe(
      "https://margaya.example/w/views/v",
    );
    expect(
      qrTargetUrl({ kind: "task", url: "https://x.example/t/1", title: "T" }),
    ).toBe("https://x.example/t/1");
  });

  it("puts a task's key under its title on a label", () => {
    expect(
      qrLabelOf(
        {
          kind: "task",
          url: "https://x.example/t/1",
          title: "Fix",
          taskKey: "WEB-6",
        },
        "one",
      ),
    ).toEqual({
      id: "one",
      url: "https://x.example/t/1",
      title: "Fix",
      subtitle: "WEB-6",
    });
    expect(
      qrLabelOf({ kind: "view", path: "/v", title: "V" }, "two").subtitle,
    ).toBeNull();
  });
});
