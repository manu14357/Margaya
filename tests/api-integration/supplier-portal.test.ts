import * as email from "@margaya/email";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  projectTable,
  purchaseOrderRevisionTable,
  purchaseOrderTable,
  qualityIssueTable,
  recordEventTable,
  supplierCarTable,
  supplierContactTable,
  supplierPortalAccountTable,
  supplierPortalSessionTable,
  supplierTable,
  taskTable,
  workspaceAppTable,
  workspaceTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  loadOrder,
  loadOrderLines,
} from "../../apps/api/src/purchase-order/core";
import { createPurchaseOrder } from "../../apps/api/src/purchase-order/create";
import { buildSnapshot } from "../../apps/api/src/purchase-order/snapshot";
import { limitSupplierEmails } from "../../apps/api/src/purchasing/platform";
import { runWrite } from "../../apps/api/src/rfq/run";
import { createShareLink } from "../../apps/api/src/share-link/service";
import {
  MAX_ACCOUNTS_PER_EMAIL,
  MAX_FAILED_ATTEMPTS,
} from "../../apps/api/src/supplier-portal/types";
import { hashPassword } from "../../apps/api/src/utils/password-hash";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import {
  type Json,
  type PurchasingScene,
  purchasingScene,
} from "./helpers/purchasing";

// The supplier portal is a security boundary: a supplier contact signs in
// with its own account, apart from workspace members, and sees only its own
// supplier's sent orders and requests for quote in one workspace.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});
afterEach(() => vi.restoreAllMocks());

const PORTAL = "/public-supplier/portal";
const PASSWORD = "Portal-pass-2026!";

const inviteTokenOf = (url: string) => url.split("#").at(-1) ?? "";

type Scene = PurchasingScene & {
  admin: Awaited<ReturnType<typeof addWorkspaceMember>>;
};

async function scene(): Promise<Scene> {
  const s = await purchasingScene();
  const admin = await addWorkspaceMember(s.workspaceId, "admin");
  return { ...s, admin };
}

async function contact(
  s: PurchasingScene,
  supplierId: string,
  name: string,
  email: string | null,
) {
  const [row] = await db
    .insert(supplierContactTable)
    .values({ workspaceId: s.workspaceId, supplierId, name, email })
    .returning();
  return row?.id ?? "";
}

const turnOn = (s: PurchasingScene, enabled = true) =>
  s.ok(s.owner, "PATCH", `${s.p}/supplier-portal/settings`, { enabled });

async function invite(
  s: PurchasingScene,
  supplierId: string,
  contactId: string,
) {
  return s.ok(
    s.owner,
    "POST",
    `${s.p}/suppliers/${supplierId}/portal-accounts`,
    {
      contactId,
    },
  );
}

/** Invited and accepted: the contact's session token. */
async function activated(
  s: PurchasingScene,
  supplierId: string,
  contactId: string,
) {
  const sent = await invite(s, supplierId, contactId);
  const res = await s.request(
    null,
    "POST",
    `${PORTAL}/invite/accept`,
    { password: PASSWORD },
    { "X-Portal-Invite": inviteTokenOf(sent.inviteUrl) },
  );
  expect(res.status, res.text).toBe(200);
  return { session: res.json.token as string, accountId: sent.account.id };
}

const as = (s: PurchasingScene, session: string | null) => ({
  get: (path: string) =>
    s.request(
      null,
      "GET",
      `${PORTAL}${path}`,
      undefined,
      session === null ? {} : { "X-Supplier-Session": session },
    ),
  post: (path: string, body: unknown = {}) =>
    s.request(
      null,
      "POST",
      `${PORTAL}${path}`,
      body,
      session === null ? {} : { "X-Supplier-Session": session },
    ),
});

const signIn = (s: PurchasingScene, body: Json) =>
  s.request(null, "POST", `${PORTAL}/sign-in`, body);

async function releasedOrder(
  s: PurchasingScene,
  supplierId: string,
  projectId?: string,
) {
  const itemId = await s.item(`ROD-${supplierId.slice(0, 6)}`);
  const order = await runWrite("test", (context) =>
    createPurchaseOrder(context, {
      workspaceId: s.workspaceId,
      userId: s.owner.id,
      supplierId,
      projectId,
      lines: [{ itemId, quantity: "4", unitPrice: "2.5" }],
    }),
  );
  await db
    .update(purchaseOrderTable)
    .set({
      status: "released",
      orderDate: "2026-12-01",
      internalNotes: "INTERNAL-ONLY",
    })
    .where(eq(purchaseOrderTable.id, order.id));
  const row = await loadOrder(db, s.workspaceId, order.id);
  const lines = await loadOrderLines(db, order.id);
  await db.insert(purchaseOrderRevisionTable).values({
    workspaceId: s.workspaceId,
    orderId: order.id,
    revision: row.revision,
    snapshot: await buildSnapshot(db, row, lines),
    total: "10",
  });
  return order;
}

/** A supplier with an active portal contact, and a second supplier. */
async function signedIn() {
  const s = await scene();
  await turnOn(s);
  const alpha = await s.supplier("Alpha");
  const beta = await s.supplier("Beta");
  const alphaContact = await contact(s, alpha, "Ana", "ana@alpha.example");
  const betaContact = await contact(s, beta, "Ben", "ben@beta.example");
  const { session, accountId } = await activated(s, alpha, alphaContact);
  return { ...s, alpha, beta, alphaContact, betaContact, session, accountId };
}

describe("supplier portal: workspace side", () => {
  it("starts off; only admins turn it on; viewers read, members can't invite", async () => {
    const s = await scene();
    const settings = await s.ok(
      s.viewer,
      "GET",
      `${s.p}/supplier-portal/settings`,
    );
    expect(settings).toMatchObject({ enabled: false });
    for (const who of [s.viewer, s.member]) {
      const res = await s.request(
        who,
        "PATCH",
        `${s.p}/supplier-portal/settings`,
        {
          enabled: true,
        },
      );
      expect(res.status, res.text).toBe(403);
    }
    expect(
      (await s.request(s.stranger, "GET", `${s.p}/supplier-portal/settings`))
        .status,
    ).toBe(403);

    const alpha = await s.supplier("Alpha");
    const ana = await contact(s, alpha, "Ana", "ana@alpha.example");
    const path = `${s.p}/suppliers/${alpha}/portal-accounts`;
    // Off: nobody can invite yet.
    expect(
      (await s.request(s.owner, "POST", path, { contactId: ana })).status,
    ).toBe(409);
    await s.ok(s.admin, "PATCH", `${s.p}/supplier-portal/settings`, {
      enabled: true,
    });
    for (const who of [s.viewer, s.member]) {
      const res = await s.request(who, "POST", path, { contactId: ana });
      expect(res.status, res.text).toBe(403);
    }
    const sent = await s.ok(s.admin, "POST", path, { contactId: ana });
    expect(sent.account).toMatchObject({
      status: "invited",
      email: "ana@alpha.example",
    });
    expect(inviteTokenOf(sent.inviteUrl)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // A viewer sees who has access, never a token or hash.
    const list = await s.request(s.viewer, "GET", path);
    expect(list.status).toBe(200);
    expect(list.json.accounts).toHaveLength(1);
    expect(list.text).not.toContain(inviteTokenOf(sent.inviteUrl));
    expect(list.text).not.toMatch(/hash/i);
    const accountId = sent.account.id;
    for (const action of ["invite", "disable", "enable", "sign-out"]) {
      const res = await s.request(
        s.member,
        "POST",
        `${s.p}/supplier-portal/accounts/${accountId}/${action}`,
        {},
      );
      expect(res.status, `${action} ${res.text}`).toBe(403);
    }
    // Another workspace's admin can't touch it.
    const other = await purchasingScene();
    const theirs = await other.request(
      other.owner,
      "POST",
      `/purchasing/${other.workspaceId}/supplier-portal/accounts/${accountId}/disable`,
      {},
    );
    expect(theirs.status).toBe(404);
  });

  it("refuses contacts without email, twice, or of a blocked supplier", async () => {
    const s = await scene();
    await turnOn(s);
    const alpha = await s.supplier("Alpha");
    const gone = await s.supplier("Gone", { status: "inactive" });
    const path = (id: string) => `${s.p}/suppliers/${id}/portal-accounts`;
    const noEmail = await contact(s, alpha, "No mail", null);
    expect(
      (await s.request(s.owner, "POST", path(alpha), { contactId: noEmail }))
        .status,
    ).toBe(422);
    const ana = await contact(s, alpha, "Ana", "ana@alpha.example");
    await invite(s, alpha, ana);
    expect(
      (await s.request(s.owner, "POST", path(alpha), { contactId: ana }))
        .status,
    ).toBe(409);
    const goneContact = await contact(s, gone, "Gil", "gil@gone.example");
    expect(
      (await s.request(s.owner, "POST", path(gone), { contactId: goneContact }))
        .status,
    ).toBe(422);
    // Another supplier's contact on this supplier's path.
    const beta = await s.supplier("Beta");
    const ben = await contact(s, beta, "Ben", "ben@beta.example");
    expect(
      (await s.request(s.owner, "POST", path(alpha), { contactId: ben }))
        .status,
    ).toBe(404);
  });
});

describe("supplier portal: invites", () => {
  it("shows the invite once, takes a password once, and expires", async () => {
    const s = await scene();
    await turnOn(s);
    const alpha = await s.supplier("Alpha");
    const ana = await contact(s, alpha, "Ana", "ana@alpha.example");
    const sent = await invite(s, alpha, ana);
    const token = inviteTokenOf(sent.inviteUrl);
    const details = await s.request(
      null,
      "GET",
      `${PORTAL}/invite`,
      undefined,
      {
        "X-Portal-Invite": token,
      },
    );
    expect(details.status, details.text).toBe(200);
    expect(details.json).toMatchObject({
      email: "ana@alpha.example",
      reset: false,
    });
    expect(details.text).not.toContain(s.workspaceId);
    expect(details.headers.get("cache-control")).toContain("no-store");

    const accept = (password: string, value = token) =>
      s.request(
        null,
        "POST",
        `${PORTAL}/invite/accept`,
        { password },
        {
          "X-Portal-Invite": value,
        },
      );
    expect((await accept("short")).status).toBe(400);
    // Long enough, and still the first thing anyone tries.
    for (const easy of [" ".repeat(12), "password12", "ana@alpha.example"]) {
      expect((await accept(easy)).status, easy).toBe(400);
    }
    const done = await accept(PASSWORD);
    expect(done.status, done.text).toBe(200);
    // Replay: the invite is spent.
    expect((await accept(PASSWORD)).status).toBe(404);
    expect(
      (
        await s.request(null, "GET", `${PORTAL}/invite`, undefined, {
          "X-Portal-Invite": token,
        })
      ).status,
    ).toBe(404);
    // Nothing stores the token or session in the clear.
    const rows = await db.select().from(supplierPortalAccountTable);
    const sessions = await db.select().from(supplierPortalSessionTable);
    const events = await db.select().from(recordEventTable);
    const audit = await db.select().from(auditLogTable);
    const everything = JSON.stringify([rows, sessions, events, audit]);
    expect(everything).not.toContain(token);
    expect(everything).not.toContain(done.json.token);
    expect(everything).not.toContain(PASSWORD);
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        "supplier_portal.invited",
        "supplier_portal.activated",
      ]),
    );

    // A new invite after expiry: refused once it runs out.
    const beta = await s.supplier("Beta");
    const ben = await contact(s, beta, "Ben", "ben@beta.example");
    const late = await invite(s, beta, ben);
    await db
      .update(supplierPortalAccountTable)
      .set({ inviteExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(supplierPortalAccountTable.id, late.account.id));
    expect((await accept(PASSWORD, inviteTokenOf(late.inviteUrl))).status).toBe(
      404,
    );
    // A malformed or missing token is the same 404.
    expect((await accept(PASSWORD, "nope")).status).toBe(404);
    expect(
      (
        await s.request(null, "POST", `${PORTAL}/invite/accept`, {
          password: PASSWORD,
        })
      ).status,
    ).toBe(404);
  });

  it("a second invite replaces the first, and works as a password reset", async () => {
    const s = await signedIn();
    const again = await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/invite`,
      {},
    );
    const token = inviteTokenOf(again.inviteUrl);
    const details = await s.request(
      null,
      "GET",
      `${PORTAL}/invite`,
      undefined,
      {
        "X-Portal-Invite": token,
      },
    );
    expect(details.json).toMatchObject({ reset: true });
    const reset = await s.request(
      null,
      "POST",
      `${PORTAL}/invite/accept`,
      { password: "Another-pass-2026" },
      { "X-Portal-Invite": token },
    );
    expect(reset.status, reset.text).toBe(200);
    // The old session ended with the new password.
    expect((await as(s, s.session).get("/me")).status).toBe(401);
    expect(
      (await signIn(s, { email: "ana@alpha.example", password: PASSWORD }))
        .status,
    ).toBe(401);
    expect(
      (
        await signIn(s, {
          email: "ana@alpha.example",
          password: "Another-pass-2026",
        })
      ).status,
    ).toBe(200);
  });
});

describe("supplier portal: sessions and scope", () => {
  it("refuses a missing, wrong or expired session with the same 401", async () => {
    const s = await signedIn();
    expect((await as(s, s.session).get("/me")).status).toBe(200);
    for (const session of [null, "nope", "a".repeat(43)]) {
      const res = await as(s, session).get("/orders");
      expect(res.status, String(session)).toBe(401);
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
    }
    await db
      .update(supplierPortalSessionTable)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await as(s, s.session).get("/me")).status).toBe(401);
  });

  it("shows only its own supplier's orders and quotes", async () => {
    const s = await signedIn();
    const mine = await releasedOrder(s, s.alpha);
    const theirs = await releasedOrder(s, s.beta);
    const portal = as(s, s.session);
    const orders = await portal.get("/orders");
    expect(orders.status, orders.text).toBe(200);
    expect(orders.json.orders.map((row: Json) => row.id)).toEqual([mine.id]);
    expect(orders.text).not.toContain("INTERNAL-ONLY");

    const page = await portal.get(`/orders/${mine.id}`);
    expect(page.status, page.text).toBe(200);
    expect(page.json).toMatchObject({ number: mine.number, canConfirm: true });
    expect(page.text).not.toContain("INTERNAL-ONLY");
    expect(page.text).not.toContain(s.workspaceId);

    for (const path of [
      `/orders/${theirs.id}`,
      `/orders/${theirs.id}/pdf`,
      "/orders/does-not-exist",
    ]) {
      const res = await portal.get(path);
      expect(res.status, path).toBe(404);
    }
    const stolen = await portal.post(`/orders/${theirs.id}/confirm`, {
      name: "Ana",
      revision: 0,
      promisedDate: "2027-01-15",
    });
    expect(stolen.status).toBe(404);

    const early = await portal.post(`/orders/${mine.id}/confirm`, {
      name: "Ana",
      revision: page.json.revision,
      promisedDate: "2020-01-01",
    });
    expect([early.status, early.text]).toEqual([
      400,
      "promisedDate: choose a day from the order date on",
    ]);
    const confirmed = await portal.post(`/orders/${mine.id}/confirm`, {
      name: "Ana",
      revision: page.json.revision,
      promisedDate: "2027-01-15",
    });
    expect(confirmed.status, confirmed.text).toBe(200);
    expect(confirmed.json).toMatchObject({ confirmedBy: "Ana" });
    expect(confirmed.text).not.toContain(s.accountId);

    // A request for quote sent to both suppliers: each sees only its own.
    const itemId = await s.item("BOLT");
    const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
      title: "Fasteners",
      internalNotes: "INTERNAL-TARGET",
      lines: [{ itemId, quantities: ["10"] }],
      supplierIds: [s.alpha, s.beta],
    });
    const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
      email: false,
    });
    const quoteOf = (name: string) =>
      sent.find((row: Json) => row.supplierName === name).quoteId as string;
    const quotes = await portal.get("/quotes");
    expect(quotes.json.quotes.map((row: Json) => row.id)).toEqual([
      quoteOf("Alpha"),
    ]);
    expect((await portal.get(`/quotes/${quoteOf("Beta")}`)).status).toBe(404);
    expect(
      (await portal.post(`/quotes/${quoteOf("Beta")}/decline`, { name: "Ana" }))
        .status,
    ).toBe(404);
    expect((await portal.get(`/quotes/${quoteOf("Beta")}/pdf`)).status).toBe(
      404,
    );
    expect(
      (
        await portal.post(`/quotes/${quoteOf("Beta")}`, {
          name: "Ana",
          currency: "USD",
          lines: [
            {
              lineId: "x",
              noBid: false,
              prices: [{ quantity: "10", unitPrice: "1" }],
            },
          ],
        })
      ).status,
    ).toBe(404);
    const quote = await portal.get(`/quotes/${quoteOf("Alpha")}`);
    expect(quote.status, quote.text).toBe(200);
    expect(quote.text).not.toContain("INTERNAL-TARGET");
    const answered = await portal.post(`/quotes/${quoteOf("Alpha")}`, {
      name: "Ana",
      currency: quote.json.currency,
      lines: quote.json.lines.map((line: Json) => ({
        lineId: line.id,
        noBid: false,
        prices: line.prices.map(({ quantity }: Json) => ({
          quantity,
          unitPrice: "2.50",
        })),
      })),
    });
    expect(answered.status, answered.text).toBe(200);
    expect(answered.json.status).toBe("submitted");
    expect(answered.text).not.toContain(s.accountId);
    const declined = await portal.post(`/quotes/${quoteOf("Alpha")}/decline`, {
      name: "Ana",
    });
    expect(declined.status, declined.text).toBe(200);
    expect(declined.text).not.toContain(s.accountId);
    // The history keeps which account answered, whatever name was typed.
    const history = (await db.select().from(recordEventTable)).filter(
      (row) =>
        (row.changes as Json | null)?.portalAccountId === s.accountId &&
        row.actorId === null,
    );
    expect(history.map((row) => row.action).sort()).toEqual([
      "confirmed",
      "declined",
      "submitted",
    ]);

    const documents = await portal.get("/documents");
    expect(documents.status).toBe(200);
    expect(
      documents.json.documents.map((row: Json) => row.recordId).sort(),
    ).toEqual([mine.id, quoteOf("Alpha")].sort());
    const corrective = await portal.get("/corrective-actions");
    expect(corrective.json).toEqual({ correctiveActions: [] });
  });

  it("can't reach another workspace, even with the same email there", async () => {
    const s = await signedIn();
    const other = await purchasingScene();
    await turnOn(other);
    const gamma = await other.supplier("Gamma");
    const theirContact = await contact(
      other,
      gamma,
      "Ana",
      "ana@alpha.example",
    );
    const theirOrder = await releasedOrder(other, gamma);
    const { session: theirs } = await activated(other, gamma, theirContact);
    const mine = await releasedOrder(s, s.alpha);
    expect(
      (await as(s, s.session).get(`/orders/${theirOrder.id}`)).status,
    ).toBe(404);
    expect((await as(other, theirs).get(`/orders/${mine.id}`)).status).toBe(
      404,
    );
    // One email, two companies: sign-in asks which, then opens that one.
    const first = await signIn(s, {
      email: "ANA@alpha.example",
      password: PASSWORD,
    });
    expect(first.status, first.text).toBe(200);
    expect(first.json.session).toBeNull();
    expect(first.json.choices).toHaveLength(2);
    expect(first.text).not.toContain(s.workspaceId);
    const target = first.json.choices.find(
      (choice: Json) => choice.accountId !== s.accountId,
    );
    const second = await signIn(s, {
      email: "ana@alpha.example",
      password: PASSWORD,
      accountId: target.accountId,
    });
    expect(second.status, second.text).toBe(200);
    const orders = await as(s, second.json.session.token).get("/orders");
    expect(orders.json.orders.map((row: Json) => row.id)).toEqual([
      theirOrder.id,
    ]);
  });

  it("ends access when the account, contact, supplier, setting or app goes", async () => {
    const s = await signedIn();
    const me = () => as(s, s.session).get("/me");
    const back = async () => {
      const res = await signIn(s, {
        email: "ana@alpha.example",
        password: PASSWORD,
      });
      expect(res.status, res.text).toBe(200);
      s.session = res.json.session.token;
    };

    // Turned off: the session ends and sign-in is refused; on again works.
    await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/disable`,
      {},
    );
    expect((await me()).status).toBe(401);
    expect(
      (await signIn(s, { email: "ana@alpha.example", password: PASSWORD }))
        .status,
    ).toBe(401);
    await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/enable`,
      {},
    );
    await back();
    expect((await me()).status).toBe(200);

    // Signed out everywhere by an admin.
    await s.ok(
      s.admin,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/sign-out`,
      {},
    );
    expect((await me()).status).toBe(401);
    await back();

    // The supplier turns inactive.
    await db
      .update(supplierTable)
      .set({ status: "inactive" })
      .where(eq(supplierTable.id, s.alpha));
    expect((await me()).status).toBe(401);
    await db
      .update(supplierTable)
      .set({ status: "active" })
      .where(eq(supplierTable.id, s.alpha));
    await back();

    // The portal setting goes off: everyone is out, and can't sign in.
    await turnOn(s, false);
    expect((await me()).status).toBe(401);
    expect(
      (await signIn(s, { email: "ana@alpha.example", password: PASSWORD }))
        .status,
    ).toBe(401);
    await turnOn(s);
    await back();

    // The Purchasing app goes off.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "purchasing"),
        ),
      );
    expect((await me()).status).toBe(401);
    await db
      .update(workspaceAppTable)
      .set({ enabled: true })
      .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
    await back();

    // The contact is deleted: its account goes with it.
    await db
      .delete(supplierContactTable)
      .where(eq(supplierContactTable.id, s.alphaContact));
    expect((await me()).status).toBe(401);
    expect(await db.select().from(supplierPortalAccountTable)).toHaveLength(0);
  });

  it("signs out, and the session no longer works", async () => {
    const s = await signedIn();
    const portal = as(s, s.session);
    expect((await portal.post("/sign-out")).status).toBe(200);
    expect((await portal.get("/me")).status).toBe(401);
  });
});

describe("supplier portal: corrective actions and other sign-ins", () => {
  it("lists only its own supplier's sent corrective actions, with Quality on", async () => {
    const s = await signedIn();
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    let n = 0;
    const scar = async (
      supplierId: string,
      status: "draft" | "sent" | "responded" | "closed",
    ) => {
      n += 1;
      const [task] = await db
        .insert(taskTable)
        .values({
          projectId: project.id,
          title: `NCR ${n}`,
          number: 100 + n,
          status: columns.todo.slug,
          columnId: columns.todo.id,
          description: "",
        })
        .returning();
      const [issue] = await db
        .insert(qualityIssueTable)
        .values({
          workspaceId: s.workspaceId,
          projectId: project.id,
          taskId: task?.id ?? "",
          number: `QI-${n}`,
        })
        .returning();
      const [row] = await db
        .insert(supplierCarTable)
        .values({
          workspaceId: s.workspaceId,
          number: `SCAR-${n}`,
          issueId: issue?.id ?? "",
          supplierId,
          status,
          request: `Bent rods, lot ${n}\nINTERNAL second line`,
          dueDate: "2027-02-01",
        })
        .returning();
      return row?.id ?? "";
    };
    const mineOpen = await scar(s.alpha, "sent");
    const mineAnswered = await scar(s.alpha, "responded");
    await scar(s.alpha, "draft");
    const theirs = await scar(s.beta, "sent");
    const portal = as(s, s.session);
    // Quality off: the tab is empty.
    expect((await portal.get("/corrective-actions")).json).toEqual({
      correctiveActions: [],
    });
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const list = await portal.get("/corrective-actions");
    expect(list.status, list.text).toBe(200);
    const rows = list.json.correctiveActions as Json[];
    expect(rows.map((row) => row.id).sort()).toEqual(
      [mineOpen, mineAnswered].sort(),
    );
    expect(rows.find((row) => row.id === mineOpen)).toMatchObject({
      status: "open",
      title: expect.stringMatching(/^Bent rods/),
      dueDate: "2027-02-01",
    });
    expect(rows.find((row) => row.id === mineAnswered)?.status).toBe(
      "answered",
    );
    expect(list.text).not.toContain(theirs);
    expect(list.text).not.toContain("INTERNAL second line");
  });

  it("names no hidden project on an order or a corrective action", async () => {
    const s = await signedIn();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "HIDDEN-PROJECT",
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const order = await releasedOrder(s, s.alpha, project.id);
    const portal = as(s, s.session);
    for (const path of ["/orders", `/orders/${order.id}`, "/documents"]) {
      const res = await portal.get(path);
      expect(res.status, res.text).toBe(200);
      expect(res.text).not.toContain("HIDDEN-PROJECT");
      expect(res.text).not.toContain(project.id);
    }
  });

  it("limits PDF downloads per account", async () => {
    const s = await signedIn();
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await as(s, s.session).get("/orders/none/pdf");
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every((status) => status === 404)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it("refuses a session left idle", async () => {
    const s = await signedIn();
    await db
      .update(supplierPortalSessionTable)
      .set({ lastSeenAt: new Date(Date.now() - 13 * 60 * 60 * 1000) });
    expect((await as(s, s.session).get("/me")).status).toBe(401);
    expect(await db.select().from(supplierPortalSessionTable)).toHaveLength(0);
  });

  it("signing in to one company does not lock the same email at another", async () => {
    const s = await signedIn();
    const other = await purchasingScene();
    await turnOn(other);
    const gamma = await other.supplier("Gamma");
    const ana = await contact(other, gamma, "Ana", "ana@alpha.example");
    const sent = await invite(other, gamma, ana);
    const set = await s.request(
      null,
      "POST",
      `${PORTAL}/invite/accept`,
      { password: "Gamma-only-pass-1" },
      { "X-Portal-Invite": inviteTokenOf(sent.inviteUrl) },
    );
    expect(set.status, set.text).toBe(200);
    for (let i = 0; i < 6; i++) {
      const res = await signIn(s, {
        email: "ana@alpha.example",
        password: PASSWORD,
      });
      expect(res.json.session, res.text).not.toBeNull();
    }
    const theirs = await signIn(s, {
      email: "ana@alpha.example",
      password: "Gamma-only-pass-1",
    });
    expect(theirs.status, theirs.text).toBe(200);
    expect(theirs.json.session).not.toBeNull();
  });

  it("keeps member sessions and portal sessions apart", async () => {
    const s = await signedIn();
    // A signed-in workspace owner without a portal session is refused.
    for (const path of ["/me", "/orders", "/documents"]) {
      const res = await s.request(s.owner, "GET", `${PORTAL}${path}`);
      expect(res.status, path).toBe(401);
    }
    // A portal session opens no workspace route.
    for (const path of [
      `${s.p}/suppliers`,
      `${s.p}/suppliers/${s.alpha}/portal-accounts`,
      `${s.p}/supplier-portal/settings`,
      `/workspace/${s.workspaceId}`,
    ]) {
      const res = await s.request(null, "GET", path, undefined, {
        "X-Supplier-Session": s.session,
      });
      expect(res.status, path).toBe(401);
    }
  });
});

type AccountValues = Partial<typeof supplierPortalAccountTable.$inferInsert>;
const setFailures = (accountId: string, values: AccountValues) =>
  db
    .update(supplierPortalAccountTable)
    .set(values)
    .where(eq(supplierPortalAccountTable.id, accountId));
const accountRow = async (accountId: string) =>
  (
    await db
      .select()
      .from(supplierPortalAccountTable)
      .where(eq(supplierPortalAccountTable.id, accountId))
  )[0];
const pendingDeletion = (workspaceId: string, pending: boolean) =>
  db
    .update(workspaceTable)
    .set({
      deletionDueAt: pending ? new Date(Date.now() + 86_400_000) : null,
    })
    .where(eq(workspaceTable.id, workspaceId));

describe("supplier portal: a contact's new email", () => {
  const patch = (
    s: Awaited<ReturnType<typeof signedIn>>,
    body: Record<string, unknown>,
  ) =>
    s.ok(
      s.member,
      "PATCH",
      `${s.p}/suppliers/${s.alpha}/contacts/${s.alphaContact}`,
      body,
    );

  it("ends the old person's access, also after it is turned on again", async () => {
    const s = await signedIn();
    const open = await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/invite`,
      {},
    );
    // Other fields, and letter case alone, change nothing.
    await patch(s, { name: "Ana B", email: "ANA@Alpha.example" });
    expect((await as(s, s.session).get("/me")).status).toBe(200);

    await patch(s, { email: "new@alpha.example" });
    expect((await as(s, s.session).get("/me")).status).toBe(401);
    expect(await accountRow(s.accountId)).toMatchObject({
      status: "disabled",
      email: "new@alpha.example",
      passwordHash: null,
      inviteTokenHash: null,
      disabledBy: s.member.id,
    });
    expect(await db.select().from(supplierPortalSessionTable)).toHaveLength(0);
    const useInvite = () =>
      s.request(
        null,
        "POST",
        `${PORTAL}/invite/accept`,
        { password: PASSWORD },
        { "X-Portal-Invite": inviteTokenOf(open.inviteUrl) },
      );
    expect((await useInvite()).status).toBe(404);

    const enabled = await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/enable`,
      {},
    );
    expect(JSON.stringify(enabled)).toContain("invited");
    expect((await useInvite()).status).toBe(404);
    for (const address of ["ana@alpha.example", "new@alpha.example"]) {
      const res = await signIn(s, { email: address, password: PASSWORD });
      expect(res.status, address).toBe(401);
    }
  });

  it("needs an email again before the account is turned on", async () => {
    const s = await signedIn();
    await patch(s, { email: null });
    expect((await as(s, s.session).get("/me")).status).toBe(401);
    const enable = await s.request(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/enable`,
      {},
    );
    expect(enable.status, enable.text).toBe(422);
  });
});

describe("supplier portal: a workspace pending deletion", () => {
  it("still reads, and refuses answers and invites", async () => {
    const s = await signedIn();
    const order = await releasedOrder(s, s.alpha);
    const portal = as(s, s.session);
    const page = await portal.get(`/orders/${order.id}`);
    const answer = { name: "Ana", revision: page.json.revision };
    const invited = await invite(s, s.beta, s.betaContact);
    const link = await db.transaction((tx) =>
      createShareLink(
        { tx },
        {
          workspaceId: s.workspaceId,
          userId: s.owner.id,
          kind: "po_ack",
          recordType: "purchase_order",
          recordId: order.id,
        },
      ),
    );
    const byLink = (method: string, path: string, body?: unknown) =>
      s.request(null, method, `/public-supplier${path}`, body, {
        "X-Share-Token": link.url.split("/").at(-1) ?? "",
      });
    const accept = () =>
      s.request(
        null,
        "POST",
        `${PORTAL}/invite/accept`,
        { password: PASSWORD },
        { "X-Portal-Invite": inviteTokenOf(invited.inviteUrl) },
      );

    await pendingDeletion(s.workspaceId, true);
    // Members read and can't write; so do the portal and the link.
    expect(
      (await s.request(s.owner, "GET", `${s.p}/orders/${order.id}`)).status,
    ).toBe(200);
    expect((await portal.get(`/orders/${order.id}`)).status).toBe(200);
    expect((await byLink("GET", "/order")).status).toBe(200);
    const refused = [
      await portal.post(`/orders/${order.id}/confirm`, answer),
      await portal.post("/quotes/any/decline", { name: "Ana" }),
      await byLink("POST", "/order/confirm", answer),
      await accept(),
    ];
    expect(refused.map((res) => res.status)).toEqual([404, 404, 404, 404]);
    const [untouched] = await db
      .select()
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, order.id));
    expect(untouched?.acknowledgedAt).toBeNull();

    await pendingDeletion(s.workspaceId, false);
    expect((await byLink("POST", "/order/confirm", answer)).status).toBe(200);
    expect(
      (await portal.post(`/orders/${order.id}/confirm`, answer)).status,
    ).toBe(200);
    expect((await accept()).status).toBe(200);
  });
});

describe("supplier portal: invite emails", () => {
  it("shows the new link when the hourly email limit is reached", async () => {
    const s = await signedIn();
    vi.spyOn(email, "isSmtpConfigured").mockReturnValue(true);
    const send = vi
      .spyOn(email, "sendSupplierPortalInviteEmail")
      .mockResolvedValue({ success: true });
    for (let i = 0; i < 200; i++) await limitSupplierEmails(s.workspaceId);
    await expect(limitSupplierEmails(s.workspaceId)).rejects.toThrow();
    const again = await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/invite`,
      {},
    );
    expect(again.emailed).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const details = await s.request(
      null,
      "GET",
      `${PORTAL}/invite`,
      undefined,
      { "X-Portal-Invite": inviteTokenOf(again.inviteUrl) },
    );
    expect(details.status, details.text).toBe(200);
  });
});

describe("supplier portal: sign-in limits", () => {
  it("a stranger's guesses don't keep a supplier out", async () => {
    const s = await signedIn();
    const { app } = createApp();
    const from = (ip: string, password: string) =>
      app.request(
        `/api${PORTAL}/sign-in`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "ana@alpha.example", password }),
        },
        { incoming: { socket: { remoteAddress: ip, remoteFamily: "IPv4" } } },
      );
    const guesses: number[] = [];
    for (let i = 0; i < 12; i++) {
      guesses.push((await from("203.0.113.7", "wrong-wrong")).status);
    }
    expect(guesses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(guesses.slice(10)).toEqual([429, 429]);
    expect((await accountRow(s.accountId))?.lockedUntil).toBeNull();
    expect((await from("198.51.100.4", PASSWORD)).status).toBe(200);
  });

  it("starts the count again after a lock, and after a while", async () => {
    const s = await signedIn();
    const wrong = () =>
      signIn(s, { email: "ana@alpha.example", password: "wrong-wrong" });
    const past = new Date(Date.now() - 60_000);
    await setFailures(s.accountId, {
      failedAttempts: MAX_FAILED_ATTEMPTS,
      failedSince: past,
      lockedUntil: past,
    });
    await wrong();
    expect(await accountRow(s.accountId)).toMatchObject({
      failedAttempts: 1,
      lockedUntil: null,
    });
    await setFailures(s.accountId, {
      failedAttempts: MAX_FAILED_ATTEMPTS - 1,
      failedSince: new Date(Date.now() - 16 * 60_000),
    });
    await wrong();
    expect(await accountRow(s.accountId)).toMatchObject({
      failedAttempts: 1,
      lockedUntil: null,
    });
    await wrong();
    expect((await accountRow(s.accountId))?.failedAttempts).toBe(2);
  });

  it("finds an account behind many others of the same email", async () => {
    const s = await signedIn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const passwordHash = await hashPassword("Someone-else-2026");
    const later = new Date(Date.now() + 60_000);
    for (let i = 0; i <= MAX_ACCOUNTS_PER_EMAIL; i++) {
      const workspaceId = `l-many-${i}`;
      await db.insert(workspaceTable).values({
        id: workspaceId,
        name: workspaceId,
        slug: workspaceId,
        createdAt: new Date(),
      });
      const [supplier] = await db
        .insert(supplierTable)
        .values({ workspaceId, number: "SU-1", name: "L", currency: "USD" })
        .returning();
      const supplierId = supplier?.id ?? "";
      const contactId = await contact(
        { ...s, workspaceId },
        supplierId,
        "Ana",
        "ana@alpha.example",
      );
      await db.insert(supplierPortalAccountTable).values({
        workspaceId,
        supplierId,
        contactId,
        email: "ana@alpha.example",
        status: "active",
        passwordHash,
        lastSignInAt: later,
      });
    }
    // Chosen by id, it is found whatever the number of other accounts.
    const chosen = await signIn(s, {
      email: "ana@alpha.example",
      password: PASSWORD,
      accountId: s.accountId,
    });
    expect(chosen.status, chosen.text).toBe(200);
    // Without one, the most recently used are checked, and it is logged.
    await setFailures(s.accountId, {
      lastSignInAt: new Date(Date.now() + 120_000),
    });
    const found = await signIn(s, {
      email: "ana@alpha.example",
      password: PASSWORD,
    });
    expect(found.status, found.text).toBe(200);
    const said = JSON.stringify(warn.mock.calls);
    expect(said).toContain("too many accounts");
    expect(said).not.toContain("ana@alpha.example");
  });

  it("locks after repeated wrong passwords, with the same answer as a wrong email", async () => {
    const s = await signedIn();
    const wrongEmail = await signIn(s, {
      email: "nobody@x.example",
      password: PASSWORD,
    });
    expect(wrongEmail.status).toBe(401);
    await setFailures(s.accountId, {
      failedAttempts: MAX_FAILED_ATTEMPTS - 1,
      failedSince: new Date(),
    });
    const last = await signIn(s, {
      email: "ana@alpha.example",
      password: "wrong-wrong",
    });
    expect(last.status).toBe(401);
    expect(last.json.message).toBe(wrongEmail.json.message);
    // Locked: even the right password is refused for now.
    const locked = await signIn(s, {
      email: "ana@alpha.example",
      password: PASSWORD,
    });
    expect(locked.status).toBe(401);
    expect(locked.json.message).toBe(wrongEmail.json.message);
    // The admin sees it locked; turning it off and on clears the lock.
    const list = await s.ok(
      s.owner,
      "GET",
      `${s.p}/suppliers/${s.alpha}/portal-accounts`,
    );
    expect(list.accounts[0].lockedUntil).not.toBeNull();
    await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/disable`,
      {},
    );
    await s.ok(
      s.owner,
      "POST",
      `${s.p}/supplier-portal/accounts/${s.accountId}/enable`,
      {},
    );
    expect(
      (await signIn(s, { email: "ana@alpha.example", password: PASSWORD }))
        .status,
    ).toBe(200);
  });

  it("rate-limits sign-in attempts", async () => {
    const s = await signedIn();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push(
        (await signIn(s, { email: `x${i}@x.example`, password: "wrong-wrong" }))
          .status,
      );
    }
    expect(statuses).toContain(429);
  });
});
