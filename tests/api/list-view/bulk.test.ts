import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";
import type { InternalApi } from "../../../apps/api/src/ai-build/dispatch";
import {
  bulkField,
  bulkIds,
  bulkValue,
  runBulkUpdate,
} from "../../../apps/api/src/list-view/bulk";
import { LISTS } from "../../../apps/api/src/list-view/lists";

const MONEY = /price|cost|amount|total|tax|rate|shipping|discount|currency/i;

describe("bulk field allow-list", () => {
  it("never offers a money field", () => {
    for (const [list, definition] of Object.entries(LISTS)) {
      for (const name of Object.keys(definition.bulk)) {
        expect(name, `${list}.${name}`).not.toMatch(MONEY);
        const body = definition.bulk[name]?.body("x") ?? {};
        for (const key of Object.keys(body)) {
          expect(key, `${list}.${name}`).not.toMatch(MONEY);
        }
      }
    }
  });

  it("refuses a field the list does not offer", () => {
    expect(() => bulkField("purchase-orders", "taxAmount")).toThrow(
      HTTPException,
    );
    expect(() => bulkField("purchase-orders", "toString")).toThrow(
      HTTPException,
    );
    expect(bulkField("purchase-orders", "buyerId").name).toBe("buyerId");
  });

  it("checks the value against the field's kind", () => {
    const day = bulkField("work-orders", "dueDate");
    expect(bulkValue(day, "2027-01-31")).toBe("2027-01-31");
    expect(bulkValue(day, null)).toBeNull();
    expect(() => bulkValue(day, "31/01/2027")).toThrow(HTTPException);
    const priority = bulkField("work-orders", "priority");
    expect(bulkValue(priority, "urgent")).toBe("urgent");
    expect(() => bulkValue(priority, "asap")).toThrow(HTTPException);
    expect(() => bulkValue(priority, null)).toThrow(HTTPException);
    const due = bulkField("sales-invoices", "dueDate");
    expect(() => bulkValue(due, null)).toThrow(HTTPException);
  });

  it("drops repeated ids and keeps the order", () => {
    expect(bulkIds(["b", "a", "b", "c"])).toEqual(["b", "a", "c"]);
  });
});

describe("runBulkUpdate", () => {
  it("sends each row to its own route and reports every row", async () => {
    const api = vi.fn<InternalApi>(async (_method, path) =>
      path.endsWith("/locked")
        ? { ok: false, status: 409, message: "A closed order can't change" }
        : path.endsWith("/hidden")
          ? { ok: false, status: 404, message: "" }
          : { ok: true, status: 200, data: null },
    ) as unknown as InternalApi;
    const results = await runBulkUpdate({
      api,
      workspaceId: "ws 1",
      plan: bulkField("purchase-orders", "buyerId"),
      value: "user-1",
      ids: ["o1", "locked", "hidden", "o1"],
    });
    expect(results).toEqual([
      { id: "o1", ok: true },
      {
        id: "locked",
        ok: false,
        status: 409,
        message: "A closed order can't change",
      },
      { id: "hidden", ok: false, status: 404, message: "Refused (404)" },
    ]);
    expect(vi.mocked(api).mock.calls[0]).toEqual([
      "PATCH",
      "/purchasing/ws%201/orders/o1",
      { buyerId: "user-1" },
    ]);
  });

  it("uses the status route for a customer's status", async () => {
    const api = vi.fn(async () => ({
      ok: true as const,
      status: 200,
      data: null,
    })) as unknown as InternalApi;
    await runBulkUpdate({
      api,
      workspaceId: "w",
      plan: bulkField("customers", "status"),
      value: "on_hold",
      ids: ["c1"],
    });
    expect(vi.mocked(api).mock.calls[0]).toEqual([
      "POST",
      "/customers/w/customers/c1/status",
      { status: "on_hold" },
    ]);
  });
});

describe("runBulkUpdate with known ids", () => {
  it("fails rows outside the workspace without calling their route", async () => {
    const api = vi.fn(async () => ({
      ok: true as const,
      status: 200,
      data: null,
    })) as unknown as InternalApi;
    const results = await runBulkUpdate({
      api,
      workspaceId: "w",
      plan: bulkField("controlled-documents", "ownerId"),
      value: "u1",
      ids: ["d1", "elsewhere"],
      known: new Set(["d1"]),
    });
    expect(results).toEqual([
      { id: "d1", ok: true },
      { id: "elsewhere", ok: false, status: 404, message: "Not found" },
    ]);
    expect(vi.mocked(api)).toHaveBeenCalledTimes(1);
  });
});
