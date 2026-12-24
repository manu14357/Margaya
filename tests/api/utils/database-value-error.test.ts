import { describe, expect, it } from "vitest";
import { databaseValueMessage } from "../../../apps/api/src/utils/database-value-error";

describe("databaseValueMessage", () => {
  it("names the value the database refused, however deep it is wrapped", () => {
    const refused = Object.assign(new Error("numeric"), { code: "22003" });
    const wrapped = new Error("Failed query", { cause: refused });
    expect(databaseValueMessage(refused)).toBe("A number is too large");
    expect(databaseValueMessage(wrapped)).toBe("A number is too large");
  });

  it("leaves every other failure a server error", () => {
    for (const error of [
      new Error("boom"),
      Object.assign(new Error("duplicate"), { code: "23505" }),
      Object.assign(new Error("odd"), { code: "toString" }),
      null,
      "text",
    ]) {
      expect(databaseValueMessage(error)).toBeNull();
    }
  });
});
