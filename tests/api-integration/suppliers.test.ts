import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  recordEventTable,
  supplierItemPriceTable,
  supplierItemTable,
  supplierTable,
  unitTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import {
  approveTask,
  type Json,
  type PurchasingScene,
  purchasingScene,
  type User,
} from "./helpers/purchasing";

// Suppliers: who may do what, prices that stay hidden, an approval that goes
// away when it should, and a CSV import that writes over nothing unasked.

beforeEach(async () => {
  await resetTestDatabase();
});

const codes = (answer: Json) =>
  (answer.problems ?? []).map((problem: Json) => problem.code);

async function create(s: PurchasingScene, body: Json, as: User = s.member) {
  return s.ok(as, "POST", `${s.p}/suppliers`, body);
}

/** An approver who is neither the owner nor the member who asks. */
async function adminOf(s: PurchasingScene) {
  return addWorkspaceMember(s.workspaceId, "admin");
}

describe("who may use suppliers", () => {
  it("follows the role, the workspace and the module switch", async () => {
    const s = await purchasingScene();
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const supplier = await create(s, { name: "Acme Tools" });
    const path = `${s.p}/suppliers/${supplier.id}`;

    // A viewer reads and changes nothing.
    expect((await s.request(s.viewer, "GET", path)).status).toBe(200);
    for (const [method, url, body] of [
      ["POST", `${s.p}/suppliers`, { name: "Other" }],
      ["PATCH", path, { name: "Other" }],
      ["DELETE", path, undefined],
      ["POST", `${path}/status`, { action: "deactivate" }],
      ["POST", `${path}/contacts`, { name: "Ann" }],
      ["POST", `${path}/locations`, { name: "Office" }],
      ["POST", `${s.p}/suppliers/import`, { csv: "name\nX" }],
      ["PATCH", `${s.p}/settings`, { shareLinkDays: 3 }],
    ] as const) {
      const res = await s.request(s.viewer, method, url, body);
      expect(res.status, `${method} ${url}`).toBe(403);
    }
    // A guest and another workspace see none of it. A workspace route a guest
    // can't use reads as missing.
    expect((await s.request(guest, "GET", path)).status).toBe(404);
    expect((await s.request(s.stranger, "GET", path)).status).toBe(403);
    expect((await s.request(null, "GET", path)).status).toBe(401);
    // Members add suppliers, but approving takes supplier:approve.
    expect(
      (
        await s.request(s.member, "POST", `${path}/status`, {
          action: "approve",
        })
      ).status,
    ).toBe(403);

    const off = await purchasingScene({ apps: ["items"] });
    expect(
      (await s.request(off.owner, "GET", `${off.p}/suppliers`)).status,
    ).toBe(403);
  });

  it("never reaches a supplier through another workspace", async () => {
    const s = await purchasingScene();
    const other = await purchasingScene();
    const supplier = await create(s, { name: "Acme Tools" });
    const path = `${other.p}/suppliers/${supplier.id}`;
    expect((await s.request(other.owner, "GET", path)).status).toBe(404);
    expect(
      (await s.request(other.owner, "PATCH", path, { phone: "1" })).status,
    ).toBe(404);
    expect((await s.request(other.owner, "DELETE", path)).status).toBe(404);
  });
});

describe("the supplier record", () => {
  it("warns about a supplier that looks the same and blocks the same name", async () => {
    const s = await purchasingScene();
    await create(s, { name: "Acme Tools, Inc.", taxId: "DE 123.456" });

    const same = await s.request(s.member, "POST", `${s.p}/suppliers`, {
      name: "acme tools, inc.",
    });
    expect(same.status).toBe(422);
    expect(codes(same.json)).toEqual(["supplier_name_taken"]);

    const similar = await s.request(s.member, "POST", `${s.p}/suppliers`, {
      name: "ACME Tools Ltd",
    });
    expect(similar.status).toBe(409);
    expect(codes(similar.json)).toEqual(["supplier_similar"]);

    const byTax = await s.request(s.member, "POST", `${s.p}/suppliers`, {
      name: "Something else",
      taxId: "de123456",
    });
    expect(codes(byTax.json)).toEqual(["supplier_similar"]);

    const kept = await create(s, {
      name: "ACME Tools Ltd",
      acknowledgedWarnings: ["supplier_similar"],
    });
    expect(kept.number).not.toBe("");
    expect(kept.status).toBe("active");
  });

  it("gives two people at once different numbers", async () => {
    const s = await purchasingScene();
    const made = await Promise.all(
      ["Alpha", "Beta", "Gamma", "Delta"].map((name) => create(s, { name })),
    );
    expect(new Set(made.map((row) => row.number)).size).toBe(4);
  });

  it("refuses a wrong email, web address and currency", async () => {
    const s = await purchasingScene();
    for (const body of [
      { name: "A", email: "not an email" },
      { name: "A", website: "javascript:alert(1)" },
      { name: "A", currency: "EURO" },
      { name: "A", stage: "Not a stage" },
      { name: "   " },
    ]) {
      const res = await s.request(s.member, "POST", `${s.p}/suppliers`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("keeps one main contact and one main address", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, { name: "Acme" });
    const path = `${s.p}/suppliers/${id}`;
    const ann = await s.ok(s.member, "POST", `${path}/contacts`, {
      name: "Ann",
      email: "ann@acme.example",
    });
    expect(ann.isDefault).toBe(true);
    const bob = await s.ok(s.member, "POST", `${path}/contacts`, {
      name: "Bob",
      isDefault: true,
    });
    let detail = await s.ok(s.viewer, "GET", path);
    expect(
      detail.contacts
        .filter((row: Json) => row.isDefault)
        .map((row: Json) => row.name),
    ).toEqual(["Bob"]);
    // The list shows the main contact.
    const list = await s.ok(s.viewer, "GET", `${s.p}/suppliers?q=bob`);
    expect(list.suppliers[0].contact.name).toBe("Bob");
    // Deleting it hands the place on.
    await s.ok(s.member, "DELETE", `${path}/contacts/${bob.id}`);
    detail = await s.ok(s.viewer, "GET", path);
    expect(detail.contacts).toMatchObject([{ name: "Ann", isDefault: true }]);

    await s.ok(s.member, "POST", `${path}/locations`, {
      name: "Office",
      city: "Ulm",
    });
    detail = await s.ok(s.viewer, "GET", path);
    expect(detail.locations).toMatchObject([
      { name: "Office", city: "Ulm", isDefault: true },
    ]);
  });

  it("deletes only a supplier nothing refers to", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, { name: "Acme" });
    const path = `${s.p}/suppliers/${id}`;
    const item = await s.item("IT-1");
    const order = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId: id,
      lines: [{ itemId: item, quantity: "1" }],
    });
    expect((await s.ok(s.owner, "GET", path)).canDelete).toBe(false);
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(409);
    await s.ok(s.owner, "DELETE", `${s.p}/orders/${order.id}`);
    // Members can't delete suppliers at all.
    expect((await s.request(s.member, "DELETE", path)).status).toBe(403);
    await s.ok(s.owner, "DELETE", path);
    expect((await s.request(s.owner, "GET", path)).status).toBe(404);
  });
});

describe("approval", () => {
  it("goes away when the name or tax ID really changes", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, { name: "Acme", taxId: "DE1" });
    const path = `${s.p}/suppliers/${id}`;
    const approved = await s.ok(s.owner, "POST", `${path}/status`, {
      action: "approve",
    });
    expect(approved.approval).toMatchObject({ approved: true });
    expect(approved.approval.approvedBy.id).toBe(s.owner.id);

    // Other fields, and the same name in other letters, change nothing.
    await s.ok(s.member, "PATCH", path, { phone: "+49 1", name: "ACME" });
    expect((await s.ok(s.member, "GET", path)).approval.approved).toBe(true);

    const asked = await s.request(s.member, "PATCH", path, { taxId: "DE2" });
    expect(asked.status).toBe(409);
    expect(codes(asked.json)).toEqual(["supplier_approval_lost"]);
    expect((await s.ok(s.member, "GET", path)).taxId).toBe("DE1");

    const changed = await s.ok(s.member, "PATCH", path, {
      taxId: "DE2",
      acknowledgedWarnings: ["supplier_approval_lost"],
    });
    expect(changed.approval).toMatchObject({
      approved: false,
      approvedBy: null,
    });
    const history = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id));
    expect(history.map((row) => row.action)).toContain("approval_removed");
  });

  it("goes away when the supplier is turned off or rejected", async () => {
    const s = await purchasingScene();
    for (const [action, status] of [
      ["deactivate", "inactive"],
      ["reject", "rejected"],
    ] as const) {
      const { id } = await create(s, { name: `For ${action}` });
      const path = `${s.p}/suppliers/${id}/status`;
      await s.ok(s.owner, "POST", path, { action: "approve" });
      const after = await s.ok(s.owner, "POST", path, { action, note: "Why" });
      expect(after.status).toBe(status);
      expect(after.approval.approved).toBe(false);
    }
  });

  it("refuses a move the status doesn't allow, and only one of two people approves", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, { name: "Acme" });
    const path = `${s.p}/suppliers/${id}/status`;
    const wrong = await s.request(s.owner, "POST", path, {
      action: "reactivate",
    });
    expect(wrong.status).toBe(409);
    expect(wrong.json.code).toBe("STATUS_CONFLICT");
    await s.ok(s.member, "POST", path, { action: "deactivate" });
    expect(
      (await s.request(s.member, "POST", path, { action: "deactivate" }))
        .status,
    ).toBe(409);
    await s.ok(s.member, "POST", path, { action: "reactivate" });

    const both = await Promise.all([
      s.request(s.owner, "POST", path, { action: "approve" }),
      s.request(s.owner, "POST", path, { action: "approve" }),
    ]);
    expect(both.map((res) => res.status).sort()).toContain(200);
    const moves = await db
      .select()
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, id),
          eq(recordEventTable.action, "approved"),
        ),
      );
    expect(moves).toHaveLength(both.filter((res) => res.status === 200).length);
    // It was in use already, so no status move is written.
    expect(moves.every((row) => !("status" in (row.changes as Json)))).toBe(
      true,
    );
  });

  it("runs on a task when a policy decides, and nothing else approves", async () => {
    const s = await purchasingScene();
    const admin = await adminOf(s);
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspaceId,
      recordType: "supplier",
      name: "New suppliers",
      approverUserIds: [admin.id],
    });
    const { id } = await create(s, { name: "Acme" });
    const path = `${s.p}/suppliers/${id}`;

    // The person with the right can't go around the policy.
    const around = await s.request(s.owner, "POST", `${path}/status`, {
      action: "approve",
    });
    expect(around.status).toBe(422);
    expect(codes(around.json)).toEqual(["supplier_approval_policy"]);
    expect((await s.ok(s.owner, "GET", path)).allowedActions).not.toContain(
      "approve",
    );

    const noProject = await s.request(s.member, "POST", `${path}/status`, {
      action: "submit",
    });
    expect(codes(noProject.json)).toEqual(["approval_project_missing"]);

    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      approvalProjectId: project.id,
    });
    const pending = await s.ok(s.member, "POST", `${path}/status`, {
      action: "submit",
    });
    expect(pending.status).toBe("pending");
    expect(pending.approval.task.projectId).toBe(project.id);

    // What was submitted can't change while it is decided.
    const blocked = await s.request(s.member, "PATCH", path, {
      name: "Other name",
    });
    expect(blocked.status).toBe(422);
    expect(codes(blocked.json)).toEqual(["supplier_approval_open"]);

    await approveTask(s, admin, pending.approval.task.id);
    const approved = await s.ok(s.member, "GET", path);
    expect(approved.status).toBe("active");
    expect(approved.approval.approved).toBe(true);
    expect(approved.approval.approvedBy.id).toBe(admin.id);
  });
});

/** A supplier with one priced item, and its ids. */
async function priced(s: PurchasingScene) {
  const { id } = await create(s, { name: "Acme" });
  const itemId = await s.item("IT-1");
  const path = `${s.p}/suppliers/${id}/items`;
  const link = await s.ok(s.member, "POST", path, {
    itemId,
    supplierPartNumber: "AC-77",
  });
  await s.ok(s.member, "PUT", `${path}/${link.id}/prices`, {
    prices: [
      { minQuantity: "1", unitPrice: "987.65", currency: "USD" },
      { minQuantity: "100", unitPrice: "876.54", currency: "USD" },
    ],
  });
  return { id, itemId, path, link };
}

describe("items and prices", () => {
  it("shows prices only to people who may see them", async () => {
    const s = await purchasingScene();
    const { id, itemId, path } = await priced(s);
    const seen = await s.ok(s.member, "GET", path);
    expect(seen.pricesHidden).toBe(false);
    expect(seen.items[0].prices.map((row: Json) => row.unitPrice)).toEqual([
      "987.65",
      "876.54",
    ]);

    // Every way a viewer can reach the supplier, searched for the numbers.
    const answers = [];
    for (const url of [
      `${s.p}/suppliers`,
      `${s.p}/suppliers/${id}`,
      path,
      `${path}/export`,
      `${s.p}/supplier-items?itemId=${itemId}`,
      `/workspace/${s.workspaceId}/records/supplier/${id}/history`,
    ]) {
      const res = await s.request(s.viewer, "GET", url);
      answers.push({ url, ...res });
      expect(res.text, url).not.toMatch(/987[.,]65|876[.,]54/);
    }
    const hidden = answers[2]?.json ?? {};
    expect(hidden.pricesHidden).toBe(true);
    expect(hidden.items[0].prices).toMatchObject([
      { minQuantity: "1", unitPrice: null },
      { minQuantity: "100", unitPrice: null },
    ]);
    const file = answers[3]?.text ?? "";
    expect(file).toContain("AC-77");
    expect(file).not.toContain("unit_price");
    expect((await s.request(s.member, "GET", `${path}/export`)).text).toContain(
      "987.65",
    );

    // History and the audit log hold no price, for anyone.
    const events = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id));
    const log = await db.select().from(auditLogTable);
    expect(withoutIds(JSON.stringify([events, log]))).not.toMatch(/987|876/);
  });

  it("takes supplier:update and the right to see prices to change them", async () => {
    const s = await purchasingScene();
    const { path, link } = await priced(s);
    const body = {
      prices: [{ minQuantity: "1", unitPrice: "1", currency: "USD" }],
    };
    expect(
      (await s.request(s.viewer, "PUT", `${path}/${link.id}/prices`, body))
        .status,
    ).toBe(403);
    for (const prices of [
      [{ minQuantity: "0", unitPrice: "1", currency: "USD" }],
      [{ minQuantity: "1", unitPrice: "-1", currency: "USD" }],
      [{ minQuantity: "1", unitPrice: "1", currency: "dollars" }],
      [
        { minQuantity: "1", unitPrice: "1", currency: "USD" },
        { minQuantity: "1.0", unitPrice: "2", currency: "USD" },
      ],
    ]) {
      const res = await s.request(
        s.member,
        "PUT",
        `${path}/${link.id}/prices`,
        {
          prices,
        },
      );
      expect(res.status, JSON.stringify(prices)).toBe(400);
    }
    // A refused list leaves the saved prices alone.
    const left = await db
      .select()
      .from(supplierItemPriceTable)
      .where(eq(supplierItemPriceTable.supplierItemId, link.id));
    expect(left).toHaveLength(2);
  });

  it("asks before the unit changes under saved prices", async () => {
    const s = await purchasingScene();
    const { path, link } = await priced(s);
    const [box] = await db
      .insert(unitTable)
      .values({
        workspaceId: s.workspaceId,
        code: "BOX",
        name: "Box",
        dimension: "count",
      })
      .returning();
    const change = { purchaseUnitId: box?.id, conversionFactor: "12" };
    const asked = await s.request(
      s.member,
      "PATCH",
      `${path}/${link.id}`,
      change,
    );
    expect(asked.status).toBe(409);
    expect(codes(asked.json)).toEqual(["supplier_prices_per_unit"]);
    const saved = await s.ok(s.member, "PATCH", `${path}/${link.id}`, {
      ...change,
      acknowledgedWarnings: ["supplier_prices_per_unit"],
    });
    expect(saved).toMatchObject({
      purchaseUnit: { code: "BOX" },
      conversionFactor: "12",
    });
  });

  it("keeps one entry per item and one preferred supplier", async () => {
    const s = await purchasingScene();
    const { id, itemId, path, link } = await priced(s);
    expect((await s.request(s.member, "POST", path, { itemId })).status).toBe(
      409,
    );
    await s.ok(s.member, "PATCH", `${path}/${link.id}`, { preferred: true });
    const other = await create(s, { name: "Borg" });
    await s.ok(s.member, "POST", `${s.p}/suppliers/${other.id}/items`, {
      itemId,
      preferred: true,
    });
    const sellers = await s.ok(
      s.viewer,
      "GET",
      `${s.p}/supplier-items?itemId=${itemId}`,
    );
    expect(
      sellers.items
        .filter((row: Json) => row.preferred)
        .map((row: Json) => row.supplier.name),
    ).toEqual(["Borg"]);
    // An item of another workspace can't be added.
    const elsewhere = await purchasingScene();
    const foreign = await elsewhere.item("XX-1");
    expect(
      (
        await s.request(s.member, "POST", `${s.p}/suppliers/${id}/items`, {
          itemId: foreign,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });
});

describe("CSV import", () => {
  const csv = [
    "name,phone,payment_terms,tax_id,status",
    "Acme,111,,DE1,active",
    "Borg,222,30 days,,",
  ].join("\n");
  const run = (s: PurchasingScene, body: Json, as: User = s.member) =>
    s.request(as, "POST", `${s.p}/suppliers/import`, body);

  it("leaves suppliers already there alone and says where they differ", async () => {
    const s = await purchasingScene();
    await create(s, { name: "Acme", phone: "999", paymentTerms: "Prepaid" });
    const check = await run(s, { csv, dryRun: true });
    expect(check.status).toBe(200);
    expect(check.json).toMatchObject({
      committed: false,
      create: 1,
      update: 0,
      skip: 1,
      problems: [],
    });
    expect(check.json.differences).toMatchObject([
      { name: "Acme", fields: expect.arrayContaining(["phone", "taxId"]) },
    ]);
    expect(await db.$count(supplierTable)).toBe(1);

    const done = await run(s, { csv });
    expect(done.json).toMatchObject({ committed: true, created: 1 });
    const acme = (await s.ok(s.member, "GET", `${s.p}/suppliers?q=acme`))
      .suppliers[0];
    expect(acme.phone).toBe("999");
  });

  it("updates on request, clears nothing, and refuses what changed since the check", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, {
      name: "Acme",
      phone: "999",
      paymentTerms: "Prepaid",
    });
    const path = `${s.p}/suppliers/${id}`;
    const check = await run(s, { csv, dryRun: true, existing: "update" });
    expect(check.json).toMatchObject({ create: 1, update: 1 });

    // Someone edits the supplier between the check and the import.
    await s.ok(s.owner, "PATCH", path, { phone: "777" });
    const late = await run(s, {
      csv,
      existing: "update",
      checkedAt: check.json.checkedAt,
    });
    expect(late.json.committed).toBe(false);
    expect((await s.ok(s.member, "GET", path)).phone).toBe("777");
    expect(await db.$count(supplierTable)).toBe(1);

    const again = await run(s, { csv, dryRun: true, existing: "update" });
    const done = await run(s, {
      csv,
      existing: "update",
      checkedAt: again.json.checkedAt,
    });
    expect(done.json).toMatchObject({
      committed: true,
      created: 1,
      updated: 1,
    });
    // The empty cell left the terms as they were.
    expect(await s.ok(s.member, "GET", path)).toMatchObject({
      phone: "111",
      taxId: "DE1",
      paymentTerms: "Prepaid",
    });
  });

  it("never approves, and never changes the name or tax ID of an approved supplier", async () => {
    const s = await purchasingScene();
    const { id } = await create(s, { name: "Acme", taxId: "DE9" });
    await s.ok(s.owner, "POST", `${s.p}/suppliers/${id}/status`, {
      action: "approve",
    });
    const refused = await run(s, { csv, existing: "update" });
    expect(refused.json.committed).toBe(false);
    expect(refused.json.problems).toMatchObject([{ row: 2, column: "tax_id" }]);
    const tried = await run(s, {
      csv: "name,approved\nZeta,yes",
    });
    expect(tried.json).toMatchObject({ committed: true });
    expect(tried.json.ignoredColumns).toContain("approved");
    const zeta = (await s.ok(s.member, "GET", `${s.p}/suppliers?q=zeta`))
      .suppliers[0];
    expect(zeta.approved).toBe(false);
  });

  it("writes every row or none, and warns about look-alikes", async () => {
    const s = await purchasingScene();
    await create(s, { name: "Acme Tools Inc" });
    const bad = await run(s, {
      csv: "name,email\nGood one,ok@x.example\nBad one,not-an-email",
    });
    expect(bad.json).toMatchObject({ committed: false });
    expect(bad.json.problems[0]).toMatchObject({ row: 3, column: "email" });
    expect(await db.$count(supplierTable)).toBe(1);

    const similar = await run(s, {
      csv: "name\nAcme Tools GmbH",
      dryRun: true,
    });
    expect(similar.json.similar).toMatchObject([
      { name: "Acme Tools GmbH", existingName: "Acme Tools Inc" },
    ]);
  });

  it("reads back its own export", async () => {
    const s = await purchasingScene();
    await create(s, { name: '=cmd, "quoted"', notes: "two\nlines" });
    const file = await s.request(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/records/supplier/export`,
    );
    expect(file.status, file.text).toBe(200);
    const back = await run(s, { csv: file.text, dryRun: true });
    expect(back.json).toMatchObject({ create: 0, skip: 1, problems: [] });
    expect(back.json.differences).toEqual([]);
  });
});

describe("settings and company details", () => {
  it("moves suppliers along when a stage is renamed and clears a removed one", async () => {
    const s = await purchasingScene();
    await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      supplierStages: ["Trial", "Preferred"],
    });
    const trial = await create(s, { name: "A", stage: "trial" });
    const preferred = await create(s, { name: "B", stage: "Preferred" });
    await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      supplierStages: ["On trial"],
      renamedStages: { Trial: "On trial" },
    });
    const stage = async (id: string) =>
      (await s.ok(s.member, "GET", `${s.p}/suppliers/${id}`)).stage;
    expect(await stage(trial.id)).toBe("On trial");
    expect(await stage(preferred.id)).toBeNull();
  });

  it("refuses wrong settings and a project of another workspace", async () => {
    const s = await purchasingScene();
    const elsewhere = await purchasingScene();
    const { project } = await createProjectFixture({
      workspaceId: elsewhere.workspaceId,
    });
    for (const [body, status] of [
      [{ overReceiptTolerancePct: "101" }, 400],
      [{ overReceiptTolerancePct: "-1" }, 400],
      [{ shareLinkDays: 0 }, 400],
      [{ requestProjectId: project.id }, 404],
      [{ approvalProjectId: project.id }, 404],
    ] as const) {
      const res = await s.request(s.owner, "PATCH", `${s.p}/settings`, body);
      expect(res.status, JSON.stringify(body)).toBe(status);
    }
    // Members read the settings, admins change them.
    expect((await s.request(s.member, "GET", `${s.p}/settings`)).status).toBe(
      200,
    );
    expect(
      (
        await s.request(s.member, "PATCH", `${s.p}/settings`, {
          shareLinkDays: 5,
        })
      ).status,
    ).toBe(403);
  });

  it("saves the company details and keeps the tax ID out of the log", async () => {
    const s = await purchasingScene();
    const path = `/workspace/${s.workspaceId}/company-profile`;
    const empty = await s.ok(s.viewer, "GET", path);
    expect(empty.displayName).toBe(s.workspace.name);
    expect(
      (await s.request(s.member, "PATCH", path, { city: "Ulm" })).status,
    ).toBe(403);
    expect((await s.request(s.stranger, "GET", path)).status).toBe(403);
    const saved = await s.ok(s.owner, "PATCH", path, {
      legalName: "Margin Works GmbH",
      taxId: "SECRET-TAX-1",
      currency: "eur",
      website: "margin.example",
    });
    expect(saved).toMatchObject({
      displayName: "Margin Works GmbH",
      currency: "EUR",
    });
    expect(
      (await s.request(s.owner, "PATCH", path, { currency: "EURO" })).status,
    ).toBe(400);
    // The new supplier starts with that currency.
    expect((await create(s, { name: "A" })).currency).toBe("EUR");
    const log = await db.select().from(auditLogTable);
    expect(log.map((row) => row.action)).toContain(
      "workspace.company_profile_changed",
    );
    expect(JSON.stringify(log)).not.toContain("SECRET-TAX-1");
  });
});

it("a supplier's entries go with it", async () => {
  const s = await purchasingScene();
  const { id } = await priced(s);
  await s.ok(s.owner, "DELETE", `${s.p}/suppliers/${id}`);
  expect(await db.$count(supplierItemTable)).toBe(0);
  expect(await db.$count(supplierItemPriceTable)).toBe(0);
});
