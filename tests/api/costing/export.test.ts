import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { assertTiesOut, detailCsv, summarize, summaryCsv } = await import(
  "../../../apps/api/src/costing/export"
);

type Row = Parameters<typeof detailCsv>[0][number];

const row = (overrides: Partial<Row>): Row => ({
  id: "c1",
  entryDate: "2026-12-01",
  projectSlug: "MFG",
  projectName: "Line 2",
  taskNumber: 7,
  taskTitle: "Fit press",
  kind: "labour",
  sourceType: "time_entry",
  sourceId: "t1",
  person: "Ada",
  seconds: 5400,
  rateMinor: 4000,
  amountMinor: 6000,
  billable: false,
  billAmountMinor: null,
  reversesId: null,
  description: null,
  ...overrides,
});

describe("cost export", () => {
  const rows = [
    row({ id: "a" }),
    row({ id: "b", reversesId: "a", seconds: -5400, amountMinor: -6000 }),
    row({ id: "c", amountMinor: 8000, seconds: 7200 }),
    row({
      id: "d",
      kind: "expense",
      sourceType: "expense",
      seconds: null,
      rateMinor: null,
      amountMinor: 1999,
      entryDate: "2026-12-02",
    }),
  ];

  it("sums a journal line per day and kind, reversals netted", () => {
    expect(summarize(rows)).toEqual([
      {
        entryDate: "2026-12-01",
        kind: "labour",
        amountMinor: 8000,
        entries: 3,
        seconds: 7200,
      },
      {
        entryDate: "2026-12-02",
        kind: "expense",
        amountMinor: 1999,
        entries: 1,
        seconds: 0,
      },
    ]);
  });

  it("ties detail and summary out exactly before writing", () => {
    expect(assertTiesOut(rows, summarize(rows))).toBe(9999);
    const broken = summarize(rows).map((group, index) =>
      index === 0 ? { ...group, amountMinor: group.amountMinor + 1 } : group,
    );
    expect(() => assertTiesOut(rows, broken)).toThrow(/tie out/);
  });

  it("leaves rates out unless the caller may read them", () => {
    const withoutRates = detailCsv(rows, "USD", false);
    const withRates = detailCsv(rows, "USD", true);
    const firstLine = (csv: string) => csv.split("\r\n")[1] ?? "";
    expect(firstLine(withoutRates)).not.toContain('"40"');
    expect(firstLine(withRates)).toContain('"40"');
    // Amounts in major units plus the exact minor units.
    expect(firstLine(withoutRates)).toContain('"60","6000","USD"');
  });

  it("leaves per-row hours out too without cost_rate:read", () => {
    const firstLine = (csv: string) => csv.split("\r\n")[1] ?? "";
    // 5400 s = 1.5 h; with the amount that would give the rate away.
    expect(firstLine(detailCsv(rows, "USD", true))).toContain('"1.5"');
    expect(firstLine(detailCsv(rows, "USD", false))).not.toContain('"1.5"');
    // The day-and-kind summary keeps its hours: it is a total.
    expect(summaryCsv(summarize(rows), "USD")).toContain('"2"');
  });

  it("guards text that a spreadsheet would run as a formula", () => {
    const csv = detailCsv([row({ taskTitle: "=HYPERLINK(1)" })], "USD", false);
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
  });

  it("writes a summary with the currency's decimals", () => {
    const csv = summaryCsv(summarize(rows), "USD");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(
      '"2026-12-02","expense","1","0","19.99","1999","USD"',
    );
  });

  it("writes the mapped account code of each kind in the last column", () => {
    const codes = { labour: "5100", expense: "6200" };
    const lines = (csv: string) => csv.replace("\uFEFF", "").split("\r\n");
    const detail = lines(detailCsv(rows, "USD", false, codes));
    expect(detail[0]?.endsWith('"account_code"')).toBe(true);
    expect(detail[1]?.endsWith('"5100"')).toBe(true);
    expect(detail[4]?.endsWith('"6200"')).toBe(true);
    const summary = lines(summaryCsv(summarize(rows), "USD", codes));
    expect(summary[0]?.endsWith('"account_code"')).toBe(true);
    expect(summary[1]).toBe(
      '"2026-12-01","labour","3","2","80","8000","USD","5100"',
    );
    // A kind without a code gets an empty cell, never another kind's code.
    const unmapped = lines(summaryCsv(summarize(rows), "USD", {}));
    expect(unmapped[2]?.endsWith('"USD",""')).toBe(true);
  });
});

describe("account codes", () => {
  it("sets, keeps and removes codes per kind", async () => {
    const { mergeAccountCodes } = await import(
      "../../../apps/api/src/costing/settings"
    );
    const current = { labour: "5100", material: "5000" };
    expect(
      mergeAccountCodes(current, { labour: " 5110 ", material: null }),
    ).toEqual({ labour: "5110" });
    expect(mergeAccountCodes(current, { expense: "" })).toEqual(current);
    expect(mergeAccountCodes(current, { overhead: "5300" })).toEqual({
      labour: "5100",
      overhead: "5300",
      material: "5000",
    });
  });
});
