import { describe, expect, it } from "vitest";
import {
  hashPin,
  pinProblem,
  verifyPin,
} from "../../../apps/api/src/shared-device/pin";

describe("shared-device PINs", () => {
  it("takes 6 to 8 digits only", () => {
    expect(pinProblem("482915")).toBeNull();
    expect(pinProblem("4829157")).toBeNull();
    expect(pinProblem("48291573")).toBeNull();
    expect(pinProblem("48291")).toBe("format");
    expect(pinProblem("482915731")).toBe("format");
    expect(pinProblem("48291a")).toBe("format");
    expect(pinProblem(" 482915")).toBe("format");
    expect(pinProblem("")).toBe("format");
  });

  it("refuses the PINs anyone tries first", () => {
    for (const pin of [
      "000000",
      "11111111",
      "123456",
      "1234567",
      "234567",
      "654321",
      "987654",
      "890123",
      "121212",
      "45454545",
    ]) {
      expect(pinProblem(pin), pin).toBe("weak");
    }
  });

  it("stores a PIN like a password and checks it", async () => {
    const stored = await hashPin("482915");
    expect(stored).not.toContain("482915");
    expect(
      stored.startsWith("$argon2id$") || stored.startsWith("$bcrypt"),
    ).toBe(true);
    expect(await verifyPin(stored, "482915")).toBe(true);
    expect(await verifyPin(stored, "482916")).toBe(false);
  });

  it("answers no for someone without a PIN, after the same work", async () => {
    expect(await verifyPin(null, "482915")).toBe(false);
    expect(await verifyPin(undefined, "decoy-pin-never-matches")).toBe(false);
  });
});
