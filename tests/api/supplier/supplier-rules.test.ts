import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  cleanCurrency,
  cleanEmail,
  cleanWebsite,
} from "../../../apps/api/src/supplier/clean";
import {
  nameKey,
  similarSuppliers,
  taxKey,
  websiteHost,
} from "../../../apps/api/src/supplier/names";
import {
  purchaseQuantity,
  requestBlock,
} from "../../../apps/api/src/supplier/requests";
import { cleanStages } from "../../../apps/api/src/supplier/settings";
import { supplierMachine } from "../../../apps/api/src/supplier/suppliers";
import { allowedActions } from "../../../apps/api/src/utils/posting";

const refused = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPException);
    return (error as HTTPException).status;
  }
  throw new Error("expected a refusal");
};

describe("is this supplier already here", () => {
  it("compares names without case, accents, marks and company forms", () => {
    expect(nameKey("ACME Tools, Inc.")).toBe(nameKey("Acmé  tools GmbH"));
    expect(nameKey("G.m.b.H. Muller")).toBe("muller");
    expect(nameKey("Acme Tools")).not.toBe(nameKey("Acme Tooling"));
    // A name that is only a company form still counts as a name.
    expect(nameKey("The Company")).not.toBe("");
  });

  it("compares web addresses by host and tax IDs by their characters", () => {
    expect(websiteHost("https://www.Acme.example/shop")).toBe("acme.example");
    expect(websiteHost("nonsense")).toBeNull();
    expect(taxKey("DE 123.456-7")).toBe("de1234567");
    expect(taxKey(" - ")).toBeNull();
  });

  it("finds the look-alikes but never the supplier itself", () => {
    const existing = [
      { id: "1", name: "Acme Tools Ltd", taxId: "DE1" },
      { id: "2", name: "Borg", website: "https://borg.example" },
      { id: "3", name: "Zeta", email: "a@zeta.example" },
    ];
    const ids = (candidate: Parameters<typeof similarSuppliers>[0]) =>
      similarSuppliers(candidate, existing).map((row) => row.id);
    expect(ids({ name: "acme tools" })).toEqual(["1"]);
    expect(ids({ name: "Other", taxId: "de-1" })).toEqual(["1"]);
    expect(ids({ name: "Other", website: "https://www.borg.example" })).toEqual(
      ["2"],
    );
    expect(ids({ id: "3", name: "Zeta", email: "a@zeta.example" })).toEqual([]);
    expect(ids({ name: "Something new" })).toEqual([]);
  });
});

describe("fields", () => {
  it("takes only web addresses a browser may open", () => {
    expect(cleanWebsite("acme.example", "website")).toMatch(
      /^https:\/\/acme\.example/,
    );
    expect(refused(() => cleanWebsite("javascript:alert(1)", "website"))).toBe(
      400,
    );
  });

  it("checks emails and currencies", () => {
    expect(cleanEmail("  ", "email")).toBeNull();
    expect(refused(() => cleanEmail("ann", "email"))).toBe(400);
    expect(cleanCurrency("eur")).toBe("EUR");
    expect(refused(() => cleanCurrency("EURO"))).toBe(400);
  });

  it("keeps each stage once, in order", () => {
    expect(cleanStages([" Trial ", "Preferred", "trial", ""])).toEqual([
      "Trial",
      "Preferred",
    ]);
  });
});

describe("status moves", () => {
  it("offers approving and rejecting only to people who may", () => {
    expect(allowedActions(supplierMachine, "pending", () => false)).toEqual([
      "withdraw",
      "deactivate",
    ]);
    expect(allowedActions(supplierMachine, "pending", () => true)).toEqual(
      expect.arrayContaining(["approve", "reject"]),
    );
    // Nobody turns a rejected supplier back on without approving it.
    expect(allowedActions(supplierMachine, "rejected", () => false)).toEqual(
      [],
    );
  });
});

describe("ordering a request", () => {
  it("rounds up to what the supplier sells", () => {
    expect(purchaseQuantity("250", "100", 0)).toBe("3");
    expect(purchaseQuantity("200", "100", 0)).toBe("2");
    expect(purchaseQuantity("1", "3", 2)).toBe("0.34");
    expect(purchaseQuantity("5", "1", 0)).toBe("5");
  });

  it("says why a request can't be ordered, the order first", () => {
    const block = (over: Partial<Parameters<typeof requestBlock>[0]> = {}) =>
      requestBlock({
        ordered: false,
        approval: null,
        group: "unstarted",
        ...over,
      });
    expect(block()).toBeNull();
    expect(block({ approval: "approved" })).toBeNull();
    expect(block({ approval: "pending" })).toBe("approval_pending");
    expect(block({ approval: "changes_requested" })).toBe("changes_requested");
    expect(block({ approval: "rejected" })).toBe("rejected");
    expect(block({ group: "cancelled" })).toBe("rejected");
    expect(block({ group: "completed" })).toBe("closed");
    expect(block({ ordered: true, approval: "pending" })).toBe("ordered");
  });
});
