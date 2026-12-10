import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/events", () => ({ publishEvent: vi.fn() }));

const {
  assertQuantityFitsUnit,
  deleteUnit,
  EACH_PROTECTED,
  isProtectedUnit,
  updateUnit,
} = await import("../../../apps/api/src/unit/service");
const { createConversionBody, createUnitBody, quantitySchema } = await import(
  "../../../apps/api/src/unit/schema"
);

const each = {
  id: "u-each",
  workspaceId: "w1",
  code: "EA",
  name: "Each",
  dimension: "count" as const,
  decimals: 0,
  active: true,
  standardCode: "EA",
  createdBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

async function status(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HTTPException) return [error.status, error.message];
    throw error;
  }
  return [200, ""];
}

describe("Each is protected", () => {
  it("is recognised by its standard code", () => {
    expect(isProtectedUnit(each)).toBe(true);
    expect(isProtectedUnit({ standardCode: "kg" })).toBe(false);
    expect(isProtectedUnit({ standardCode: null })).toBe(false);
  });

  it("can't be renamed, recoded, turned off or deleted", async () => {
    expect(await status(updateUnit(each, "u1", { name: "Piece" }))).toEqual([
      409,
      EACH_PROTECTED,
    ]);
    expect(await status(updateUnit(each, "u1", { code: "PC" }))).toEqual([
      409,
      EACH_PROTECTED,
    ]);
    expect(await status(updateUnit(each, "u1", { active: false }))).toEqual([
      409,
      EACH_PROTECTED,
    ]);
    expect(await status(deleteUnit(each, "u1"))).toEqual([409, EACH_PROTECTED]);
  });

  it("allows a no-op save with its own name and code", async () => {
    expect(
      await status(updateUnit(each, "u1", { name: "Each", code: "EA" })),
    ).toEqual([200, ""]);
  });
});

describe("quantities", () => {
  it("are decimal strings that fit numeric(18, 6)", () => {
    expect(quantitySchema.safeParse("12.5").success).toBe(true);
    expect(quantitySchema.safeParse("-3").success).toBe(true);
    expect(quantitySchema.safeParse(12.5).success).toBe(false);
    expect(quantitySchema.safeParse("1e3").success).toBe(false);
    expect(quantitySchema.safeParse("1000000000000").success).toBe(false);
  });

  it("carry no more decimal places than their unit allows", () => {
    expect(() => assertQuantityFitsUnit("3", each)).not.toThrow();
    expect(() => assertQuantityFitsUnit("3.000", each)).not.toThrow();
    expect(() => assertQuantityFitsUnit("2.5", each)).toThrow(HTTPException);
    expect(() =>
      assertQuantityFitsUnit("0.125", { code: "kg", decimals: 3 }),
    ).not.toThrow();
  });
});

describe("unit and conversion bodies", () => {
  it("keep codes short, without spaces, case kept", () => {
    expect(
      createUnitBody.safeParse({
        code: "kg",
        name: "Kilogram",
        dimension: "mass",
      }).success,
    ).toBe(true);
    expect(
      createUnitBody.safeParse({ code: "a b", name: "x", dimension: "mass" })
        .success,
    ).toBe(false);
    expect(
      createUnitBody.safeParse({
        code: "ABCDEFGHIJK",
        name: "x",
        dimension: "mass",
      }).success,
    ).toBe(false);
    expect(
      createUnitBody.safeParse({ code: "kg", name: "x", dimension: "weight" })
        .success,
    ).toBe(false);
    expect(
      createUnitBody.safeParse({
        code: "kg",
        name: "x",
        dimension: "mass",
        decimals: 7,
      }).success,
    ).toBe(false);
  });

  it("need a factor above zero with at most 12 digits each side", () => {
    const parse = (factor: string) =>
      createConversionBody.safeParse({ fromUnitId: "a", toUnitId: "b", factor })
        .success;
    expect(parse("0.0254")).toBe(true);
    expect(parse("12")).toBe(true);
    expect(parse("0")).toBe(false);
    expect(parse("0.000")).toBe(false);
    expect(parse("-1")).toBe(false);
    expect(parse("0.0000000000001")).toBe(false);
    expect(parse("1e2")).toBe(false);
  });
});
