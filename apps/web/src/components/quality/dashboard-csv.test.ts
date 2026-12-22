import { describe, expect, it } from "vitest";
import { dashboardCsv } from "./dashboard-csv";

describe("dashboardCsv", () => {
  it("writes one line per row under its section, safe for spreadsheets", () => {
    const text = dashboardCsv(
      { section: "Section", label: "Name", count: "Count" },
      [
        { title: "Figures", rows: [{ label: "Open", count: 3 }] },
        {
          title: "By supplier",
          rows: [
            { label: 'Acme "North"', count: 2 },
            { label: "=SUM(A1)", count: 1 },
          ],
        },
        { title: "Empty", rows: [] },
      ],
    );
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(text.slice(1).split("\r\n")).toEqual([
      '"Section","Name","Count"',
      '"Figures","Open","3"',
      '"By supplier","Acme ""North""","2"',
      `"By supplier","'=SUM(A1)","1"`,
      "",
    ]);
  });
});
