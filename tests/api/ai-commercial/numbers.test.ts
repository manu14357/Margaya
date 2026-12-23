import { describe, expect, it } from "vitest";
import { numbersNotIn } from "../../../apps/api/src/ai-commercial/numbers";

const FACTS =
  "Short 1200.5 pcs in week 7. Needed by 2027-03-08. Order PO-41, 12 days late.";

describe("numbers an answer made up", () => {
  it("names only those the facts don't hold", () => {
    expect(
      numbersNotIn("PO-41 is 12 days late; 15 pcs would help.", FACTS),
    ).toEqual(["15"]);
    expect(numbersNotIn("Nothing to add.", FACTS)).toEqual([]);
  });

  it("accepts the same number written another way", () => {
    for (const written of [
      "1,200.5",
      "1.200,5",
      "1 200,5",
      "1’200.5",
      "1200,50",
      "١٬٢٠٠٫٥",
    ]) {
      expect(numbersNotIn(`You are ${written} short.`, FACTS)).toEqual([]);
    }
  });

  it("accepts a date in any spelling", () => {
    for (const written of ["8 March 2027", "08.03.2027", "3/8/27"]) {
      expect(numbersNotIn(`Needed on ${written}`, FACTS)).toEqual([]);
    }
    expect(numbersNotIn("Needed on 9 March 2027", FACTS)).toEqual(["9"]);
  });

  it("leaves list markers out", () => {
    expect(numbersNotIn("1. Call\n2. Ask about week 7", FACTS)).toEqual([]);
  });
});
