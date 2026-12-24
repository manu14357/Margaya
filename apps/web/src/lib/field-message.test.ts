import { describe, expect, it } from "vitest";
import { plainFieldMessage } from "./field-message";

describe("plainFieldMessage", () => {
  it.each([
    ["unitPrice: a number", "Unit price: a number"],
    ["lines.0.quantity: can't be empty", "Quantity: can't be empty"],
    ["breaks[0].minQuantity: above 0", "Min quantity: above 0"],
    ["itemId: item not found", "Item: item not found"],
    ["supplierIds: choose one", "Supplier: choose one"],
    ["name: required", "Name: required"],
  ])("turns %j into words", (message, words) => {
    expect(plainFieldMessage(message)).toBe(words);
  });

  it.each([
    "IT-00001: choose a reason.",
    "A quantity in EA has at most 0 decimal places",
    "Order X1: the start date is after the due date",
    "https://a.test is not allowed",
    "note:",
    "",
  ])("keeps %j", (message) => {
    expect(plainFieldMessage(message)).toBe(message);
  });
});
