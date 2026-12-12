import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));
vi.mock("../../apps/api/src/utils/require-workspace-permission", () => ({
  workspacePermissionChecker: vi.fn(),
}));

const { maySeeExpected } = await import(
  "../../apps/api/src/inventory-count/access"
);

const counter = { read: false, move: false, count: true, adjust: false };
const member = { read: true, move: true, count: true, adjust: false };
const manager = { read: true, move: true, count: true, adjust: true };
const statuses = [
  "draft",
  "counting",
  "confirmed",
  "in_approval",
  "posted",
  "cancelled",
] as const;

describe("who sees what the books expect", () => {
  it("never shows it without stock:read, whatever else the role holds", () => {
    for (const status of statuses) {
      for (const blind of [true, false]) {
        expect(maySeeExpected({ blind, status }, counter)).toBe(false);
        expect(
          maySeeExpected({ blind, status }, { ...manager, read: false }),
        ).toBe(false);
      }
    }
  });

  it("shows an open count to people with stock:read", () => {
    for (const status of statuses) {
      expect(maySeeExpected({ blind: false, status }, member)).toBe(true);
    }
  });

  it("hides a blind count from the people counting, never from managers", () => {
    for (const status of ["draft", "counting"] as const) {
      expect(maySeeExpected({ blind: true, status }, member)).toBe(false);
      expect(maySeeExpected({ blind: true, status }, counter)).toBe(false);
      expect(maySeeExpected({ blind: true, status }, manager)).toBe(true);
    }
  });

  it("shows a blind count to people with stock:adjust, and to all readers once posted", () => {
    for (const status of ["confirmed", "in_approval", "cancelled"] as const) {
      expect(maySeeExpected({ blind: true, status }, manager)).toBe(true);
      expect(maySeeExpected({ blind: true, status }, member)).toBe(false);
    }
    expect(maySeeExpected({ blind: true, status: "posted" }, member)).toBe(
      true,
    );
  });
});
