import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { customerTable } from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { floorScene, type Json, ok } from "./helpers/production-floor";

// A work order's customer as a record behind its name, and whether its due
// date is a target or fixed.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("a work order's customer and due date kind", () => {
  it("links a customer, keeps the link only while the name is the customer's", async () => {
    const s = await floorScene();
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId: s.workspaceId,
        number: "CU-1",
        name: "Northwind",
        currency: "USD",
      })
      .returning();
    const customerId = customer?.id ?? "";
    const base = `/production/${s.workspaceId}/orders`;
    const call = (method: string, path: string, body?: Json) =>
      s.request(s.owner, method, `${base}${path}`, body);
    const made = await ok(
      await call("POST", "", { itemId: s.itemId, quantity: "2", customerId }),
    );
    const url = `/${made.id}`;
    const facts = async () => {
      const order = await ok(await call("GET", url));
      return {
        customerId: order.customerId,
        customerName: order.customerName,
        deadlineType: order.deadlineType,
      };
    };
    expect(await facts()).toEqual({
      customerId,
      customerName: "Northwind",
      deadlineType: "soft",
    });

    const patch = async (body: Json) => {
      const res = await call("PATCH", url, body);
      expect(res.status, res.text).toBe(200);
      return facts();
    };
    expect((await patch({ deadlineType: "hard" })).deadlineType).toBe("hard");
    // The same name in other letters keeps the link; another name drops it.
    expect(await patch({ customerName: "NORTHWIND" })).toMatchObject({
      customerId,
      customerName: "NORTHWIND",
    });
    expect(await patch({ customerName: "Walk-in" })).toMatchObject({
      customerId: null,
      customerName: "Walk-in",
    });
    expect(await patch({ customerId })).toMatchObject({
      customerId,
      customerName: "Northwind",
    });
    expect(await patch({ customerId: null })).toMatchObject({
      customerId: null,
      customerName: "Northwind",
    });

    const wrong = await call("PATCH", url, { customerId: "no-such-customer" });
    expect(wrong.status).toBe(400);
    const kind = await call("PATCH", url, { deadlineType: "maybe" });
    expect(kind.status).toBe(400);
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    const denied = await s.request(viewer, "PATCH", `${base}${url}`, {
      deadlineType: "soft",
    });
    expect(denied.status).toBe(403);
    expect((await facts()).deadlineType).toBe("hard");
  });

  it("lists orders by customer record, naming the customer and the due date kind", async () => {
    const s = await floorScene();
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId: s.workspaceId,
        number: "CU-1",
        name: "Northwind",
        currency: "USD",
      })
      .returning();
    const customerId = customer?.id ?? "";
    const base = `/production/${s.workspaceId}/orders`;
    const linked = await ok(
      await s.request(s.owner, "POST", base, {
        itemId: s.itemId,
        quantity: "2",
        customerId,
        deadlineType: "hard",
      }),
    );
    await ok(
      await s.request(s.owner, "POST", base, {
        itemId: s.itemId,
        quantity: "1",
        customerName: "Walk-in",
      }),
    );
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    const list = await ok(
      await s.request(viewer, "GET", `${base}?customerId=${customerId}`),
    );
    expect(list.total).toBe(1);
    expect(list.orders).toEqual([
      expect.objectContaining({
        id: linked.id,
        customerId,
        customerName: "Northwind",
        deadlineType: "hard",
      }),
    ]);
    const all = await ok(await s.request(viewer, "GET", base));
    expect(
      (all.orders as Json[]).map((order) => [
        order.customerName,
        order.customerId,
        order.deadlineType,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["Northwind", customerId, "hard"],
        ["Walk-in", null, "soft"],
      ]),
    );
  });
});
