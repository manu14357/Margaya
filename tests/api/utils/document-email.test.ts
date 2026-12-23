import { describe, expect, it } from "vitest";
import {
  ccField,
  emailAddresses,
} from "../../../apps/api/src/utils/document-email";

describe("document email addresses", () => {
  it("joins each list once, lower case, and keeps the main people out of the copies", () => {
    expect(
      emailAddresses(
        [" Bo@Customer.example", "bo@customer.example", "ann@x.example"],
        ["ANN@x.example", "cy@x.example", "cy@x.example", ""],
      ),
    ).toEqual({ to: "bo@customer.example, ann@x.example", cc: "cy@x.example" });
  });

  it("says no copies when none are left", () => {
    expect(emailAddresses(["a@x.example"], ["A@x.example"]).cc).toBeNull();
    expect(emailAddresses(["a@x.example"]).cc).toBeNull();
  });

  it("reads the copy list like the To list, empty when left out", () => {
    expect(ccField.parse(undefined)).toEqual([]);
    expect(ccField.parse([" Ann@X.example "])).toEqual(["ann@x.example"]);
    expect(ccField.safeParse(["nope"]).success).toBe(false);
    expect(
      ccField.safeParse(Array.from({ length: 11 }, (_, i) => `p${i}@x.example`))
        .success,
    ).toBe(false);
  });
});
