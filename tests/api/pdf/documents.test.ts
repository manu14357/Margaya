import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const registry = await import("../../../apps/api/src/app-record/registry");
const { findRecordPdfDocument } = await import(
  "../../../apps/api/src/pdf/service"
);

const build = async () => ({
  title: { t: "pdf:itemSheet.title" as const },
  blocks: [],
  fileName: "x",
});

afterEach(() => {
  registry.resetRecordPdfDocuments();
  registry.resetAppRecordTypes();
});

describe("record PDF documents", () => {
  it("finds documents a type lists itself and ones added later, by key", () => {
    registry.registerAppRecordType({
      type: "widget",
      appKey: "items",
      permission: { item: ["read"] },
      pdfDocuments: [{ key: "sheet", build }],
    } as never);
    const bom = { key: "bom", permission: { item_method: ["read"] }, build };
    registry.registerRecordPdfDocument("widget", bom);
    expect(findRecordPdfDocument("widget", "sheet")?.key).toBe("sheet");
    expect(findRecordPdfDocument("widget", "bom")).toBe(bom);
    expect(findRecordPdfDocument("widget", "label")).toBeUndefined();
    expect(findRecordPdfDocument("gadget", "sheet")).toBeUndefined();
  });

  it("lets an added document replace a listed one with the same key", () => {
    registry.registerAppRecordType({
      type: "widget",
      appKey: "items",
      permission: { item: ["read"] },
      pdfDocuments: [{ key: "sheet", build }],
    } as never);
    const replacement = { key: "sheet", build };
    registry.registerRecordPdfDocument("widget", replacement);
    expect(registry.recordPdfDocuments("widget")).toEqual([replacement]);
  });

  it("registers the item sheet and BOM report, the BOM behind item_method:read", async () => {
    // The builders read the items tables; only the registration matters here.
    vi.doMock("../../../apps/api/src/pdf/documents/item", () => ({
      buildItemSheet: build,
      buildBomReport: build,
    }));
    await import("../../../apps/api/src/pdf/documents");
    const keys = registry
      .recordPdfDocuments("item")
      .map((document) => document.key);
    expect(keys).toEqual(expect.arrayContaining(["sheet", "bom"]));
    const bom = registry
      .recordPdfDocuments("item")
      .find((d) => d.key === "bom");
    expect(bom?.permission).toEqual({ item_method: ["read"] });
  });
});
