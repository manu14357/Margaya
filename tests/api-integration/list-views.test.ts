import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  listViewTable,
  purchaseOrderTable,
  recordEventTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { purchasingScene } from "./helpers/purchasing";

// Saved views of the app lists, and the bulk "change one field": who sees
// and changes a view (owner, other member, viewer; private and shared; the
// workspace boundary), and a bulk change where one row may change and
// another may not.

beforeEach(async () => {
  await resetTestDatabase();
});

const LIST = "purchase-orders";

async function scene() {
  const s = await purchasingScene();
  const views = `/list-view/${s.workspaceId}`;
  return { ...s, views };
}

describe("saved list views", () => {
  it("keeps a private view to its owner, even from admins", async () => {
    const s = await scene();
    const mine = await s.ok(s.member, "POST", s.views, {
      list: LIST,
      name: "Late ones",
      filters: { status: "late", sort: "due" },
      hiddenColumns: ["project"],
    });
    expect(mine).toMatchObject({
      name: "Late ones",
      shared: false,
      mine: true,
      canEdit: true,
      filters: { status: "late", sort: "due" },
      hiddenColumns: ["project"],
    });

    const own = await s.ok(s.member, "GET", `${s.views}?list=${LIST}`);
    expect(own.views.map((view: { name: string }) => view.name)).toEqual([
      "Late ones",
    ]);
    expect(own.canShare).toBe(false);
    const owners = await s.ok(s.owner, "GET", `${s.views}?list=${LIST}`);
    expect(owners.views).toEqual([]);
    expect(owners.canShare).toBe(true);

    // Another person's private view is not there at all.
    const path = `${s.views}/${mine.id}`;
    expect(
      (await s.request(s.owner, "PATCH", path, { name: "Mine now" })).status,
    ).toBe(404);
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(404);
    // Its own list only.
    const other = await s.ok(s.member, "GET", `${s.views}?list=items`);
    expect(other.views).toEqual([]);
  });

  it("keeps a shared view when its owner's account is gone", async () => {
    const s = await scene();
    const shared = await s.ok(s.owner, "POST", s.views, {
      list: LIST,
      name: "Everyone's",
      filters: { status: "late" },
      shared: true,
    });
    await db
      .update(listViewTable)
      .set({ ownerId: null })
      .where(eq(listViewTable.id, shared.id));
    const seen = await s.ok(s.member, "GET", `${s.views}?list=${LIST}`);
    expect(seen.views).toMatchObject([
      { name: "Everyone's", mine: false, canEdit: false, ownerName: null },
    ]);
    // Unshared, it belongs to whoever did it, so it doesn't vanish.
    const path = `${s.views}/${shared.id}`;
    expect(await s.ok(s.owner, "PATCH", path, { shared: false })).toMatchObject(
      { shared: false, mine: true },
    );
  });

  it("shares only with workspace:manage_settings", async () => {
    const s = await scene();
    const refused = await s.request(s.member, "POST", s.views, {
      list: LIST,
      name: "Team",
      shared: true,
    });
    expect(refused.status).toBe(403);

    const mine = await s.ok(s.member, "POST", s.views, {
      list: LIST,
      name: "Mine",
    });
    expect(
      (
        await s.request(s.member, "PATCH", `${s.views}/${mine.id}`, {
          shared: true,
        })
      ).status,
    ).toBe(403);

    const team = await s.ok(s.owner, "POST", s.views, {
      list: LIST,
      name: "Open orders",
      filters: { status: "open" },
      shared: true,
    });
    // Everyone who reads the list sees it; only managers change it.
    for (const who of [s.member, s.viewer]) {
      const seen = await s.ok(who, "GET", `${s.views}?list=${LIST}`);
      const shared = seen.views.find(
        (view: { id: string }) => view.id === team.id,
      );
      expect(shared).toMatchObject({ shared: true, mine: false });
      expect(shared.canEdit).toBe(false);
      expect(
        (
          await s.request(who, "PATCH", `${s.views}/${team.id}`, {
            name: "Renamed",
          })
        ).status,
      ).toBe(403);
      expect(
        (await s.request(who, "DELETE", `${s.views}/${team.id}`)).status,
      ).toBe(403);
    }
    // A viewer may keep views of their own.
    const viewers = await s.ok(s.viewer, "POST", s.views, {
      list: LIST,
      name: "Viewer's",
    });
    expect(viewers.mine).toBe(true);
    expect(
      (await s.request(s.viewer, "DELETE", `${s.views}/${viewers.id}`)).status,
    ).toBe(204);

    const renamed = await s.ok(s.owner, "PATCH", `${s.views}/${team.id}`, {
      name: "Open POs",
    });
    expect(renamed.name).toBe("Open POs");
    expect(
      (await s.request(s.owner, "DELETE", `${s.views}/${team.id}`)).status,
    ).toBe(204);
  });

  it("stays inside its workspace and needs the list's right and app", async () => {
    const s = await scene();
    const team = await s.ok(s.owner, "POST", s.views, {
      list: LIST,
      name: "Open",
      shared: true,
    });
    // Someone from another workspace learns nothing.
    expect(
      (await s.request(s.stranger, "GET", `${s.views}?list=${LIST}`)).status,
    ).toBe(403);
    const theirs = await scene();
    const elsewhere = await s.ok(
      theirs.owner,
      "GET",
      `${theirs.views}?list=${LIST}`,
    );
    expect(elsewhere.views).toEqual([]);
    expect(
      (
        await s.request(theirs.owner, "PATCH", `${theirs.views}/${team.id}`, {
          name: "x",
        })
      ).status,
    ).toBe(404);

    // Sales is off here: its lists are closed.
    const sales = await s.request(
      s.owner,
      "GET",
      `${s.views}?list=sales-orders`,
    );
    expect(sales.status).toBe(403);
    expect(sales.json.code).toBe("APP_DISABLED");
    // The app switched off closes its list's views too.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "purchasing"));
    expect(
      (await s.request(s.member, "GET", `${s.views}?list=${LIST}`)).status,
    ).toBe(403);
  });
});

describe("bulk change one field", () => {
  it("changes the rows it may and reports the one it may not", async () => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const orders = `${s.p}/orders`;
    const { id: ours } = await s.ok(s.owner, "POST", orders, { supplierId });
    // An order of another workspace: the row's own route refuses it.
    const theirs = await scene();
    const theirSupplier = await theirs.supplier("Other");
    const { id: foreign } = await theirs.ok(
      theirs.owner,
      "POST",
      `${theirs.p}/orders`,
      {
        supplierId: theirSupplier,
      },
    );

    const result = await s.ok(s.member, "POST", `${s.views}/bulk-update`, {
      list: LIST,
      field: "requiredDate",
      value: "2031-03-04",
      ids: [ours, foreign],
    });
    expect(result.updated).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results[0]).toEqual({ id: ours, ok: true });
    expect(result.results[1]).toMatchObject({ id: foreign, ok: false });
    expect([403, 404]).toContain(result.results[1].status);
    expect(result.results[1].message.length).toBeGreaterThan(0);

    const [changed] = await db
      .select({ requiredDate: purchaseOrderTable.requiredDate })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, ours));
    expect(changed?.requiredDate).toBe("2031-03-04");
    const [untouched] = await db
      .select({ requiredDate: purchaseOrderTable.requiredDate })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, foreign));
    expect(untouched?.requiredDate).toBeNull();
    // The order's own history records it, as a single change does.
    const events = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, ours));
    expect(events.map((event) => event.action)).toContain("updated");
  });

  it("needs the list's update right and refuses money and unknown fields", async () => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, { supplierId });
    const bulk = `${s.views}/bulk-update`;
    const viewer = await s.request(s.viewer, "POST", bulk, {
      list: LIST,
      field: "requiredDate",
      value: "2031-03-04",
      ids: [id],
    });
    expect(viewer.status).toBe(403);
    for (const field of ["shippingCost", "taxAmount", "currency"]) {
      const money = await s.request(s.owner, "POST", bulk, {
        list: LIST,
        field,
        value: "1",
        ids: [id],
      });
      expect(money.status, field).toBe(400);
    }
    // A dot segment would point the row at another route.
    const dots = await s.request(s.owner, "POST", bulk, {
      list: LIST,
      field: "requiredDate",
      value: "2031-03-04",
      ids: [".."],
    });
    expect(dots.status).toBe(400);
    const badDay = await s.request(s.owner, "POST", bulk, {
      list: LIST,
      field: "requiredDate",
      value: "soon",
      ids: [id],
    });
    expect(badDay.status).toBe(400);
  });
});
