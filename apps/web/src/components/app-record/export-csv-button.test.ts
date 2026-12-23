import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/mutations/app-record/use-app-record-mutations", () => ({
  useExportRecordList: () => ({}),
}));

const { exportQuery } = await import("./export-csv-button");

describe("exportQuery", () => {
  it("sends the list's filters, without paging or empty values", () => {
    expect(
      exportQuery({
        q: "bore",
        status: "open",
        severity: "",
        cursor: "abc",
        limit: 50,
        days: 30,
        tags: ["a"],
        flag: undefined,
      }),
    ).toEqual({ q: "bore", status: "open", days: "30" });
    expect(exportQuery(undefined)).toBeUndefined();
  });
});
