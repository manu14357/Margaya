import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { floorOperatorEmail, generateOperatorPin, isFloorOperatorEmail } =
  await import("../../../apps/api/src/floor-operator/identity");
const { pinProblem } = await import("../../../apps/api/src/shared-device/pin");

describe("floor operator identity", () => {
  it("gives operators an address that can never receive mail", () => {
    const email = floorOperatorEmail("abc123");
    expect(email).toBe("operator-abc123@floor.margaya.invalid");
    expect(email.endsWith(".invalid")).toBe(true);
    expect(isFloorOperatorEmail(email)).toBe(true);
    expect(isFloorOperatorEmail(" Operator-X@FLOOR.MARGAYA.INVALID ")).toBe(
      true,
    );
  });

  it("never mistakes a real address for an operator's", () => {
    for (const email of [
      "worker@example.com",
      "floor.margaya.invalid@example.com",
      "a@sub.floor.margaya.invalid.example.com",
      "agent-1@agents.margaya.invalid",
      "",
      null,
      undefined,
    ]) {
      expect(isFloorOperatorEmail(email), String(email)).toBe(false);
    }
  });

  it("makes six-digit PINs that pass the person PIN rules", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const pin = generateOperatorPin();
      expect(pin).toMatch(/^\d{6}$/);
      expect(pinProblem(pin), pin).toBeNull();
      seen.add(pin);
    }
    // Random, not a fixed or short-cycled sequence.
    expect(seen.size).toBeGreaterThan(450);
  });
});
