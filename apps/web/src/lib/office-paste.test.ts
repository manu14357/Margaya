import { describe, expect, it } from "vitest";
import { officeListsToHtml } from "./office-paste";

const item = (text: string, marker: string, level = 1) =>
  `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>${text}</p>`;

const lists = (html: string) =>
  officeListsToHtml(html)
    .replace(/<\/?p[^>]*>/g, "")
    .replace(/\s+/g, " ");

describe("officeListsToHtml", () => {
  it("turns Word's list paragraphs into nested lists", () => {
    expect(
      lists(
        `<p>Before</p>${item("One", "·")}${item("Inner <b>bold</b>", "o", 2)}${item("Two", "·")}<p>After</p>`,
      ),
    ).toBe(
      "Before<ul><li>One<ul><li>Inner <b>bold</b></li></ul></li><li>Two</li></ul>After",
    );
  });

  it("tells numbers from bullets and keeps separate lists apart", () => {
    expect(
      lists(
        `${item("First", "1.")}${item("Second", "2.")}${item("Point", "·")}<p>Text</p>${item("Again", "a)")}`,
      ),
    ).toBe(
      "<ol><li>First</li><li>Second</li></ol><ul><li>Point</li></ul>Text<ol><li>Again</li></ol>",
    );
  });

  it("leaves other pastes as they are", () => {
    const html = "<p>Plain</p><ul><li>Real list</li></ul>";
    expect(officeListsToHtml(html)).toBe(html);
  });
});
