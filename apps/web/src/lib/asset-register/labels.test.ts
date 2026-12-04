import { describe, expect, it } from "vitest";
import { assetLabels, reportLabels } from "./labels";

const assets = [
  { id: "a1", name: "Press 4", code: "PR-04" },
  { id: "a2", name: "Forklift 7", code: "FL-07" },
];

describe("asset labels", () => {
  it("opens each asset's page and prints its code", () => {
    const labels = assetLabels("w 1", assets);
    expect(labels[0]).toMatchObject({
      id: "a1",
      title: "Press 4",
      subtitle: "PR-04",
    });
    expect(labels[0]?.url).toMatch(
      /\/dashboard\/workspace\/w%201\/assets\/a1$/,
    );
  });

  it("uses the report link of each asset and skips those without one", () => {
    const labels = reportLabels(assets, [
      { assetId: "a2", path: "/request-form/tok?preset=p2" },
    ]);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ id: "a2", subtitle: "FL-07" });
    expect(labels[0]?.url).toMatch(/\/request-form\/tok\?preset=p2$/);
  });
});
