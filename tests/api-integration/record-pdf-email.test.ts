import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { customerContactTable } from "../../apps/api/src/database/schema";
import { type UnitScene, unitScene } from "./helpers/customer-units";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import {
  sentSupplierOrderEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// A customer document by email from the record's page: the return slip,
// with a copy list, once per two minutes unless asked, and only for people
// who may change the record.

beforeEach(async () => {
  await resetTestDatabase();
  sentSupplierOrderEmails.length = 0;
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
});

async function slipScene() {
  const s = await unitScene({ sales: false });
  const [contact] = await db
    .insert(customerContactTable)
    .values({
      workspaceId: s.workspaceId,
      customerId: s.acme,
      name: "Bo",
      email: "bo@customer.example",
    })
    .returning();
  const draft = await s.newReturn({
    customerId: s.acme,
    contactId: contact?.id,
    internalNotes: "INTERNAL-RETURN-NOTE",
    lines: [{ description: "Seal", quantity: "3", reason: "Leaks" }],
  });
  const record = `/workspace/${s.workspaceId}/records/service_return/${draft.id}`;
  return {
    s,
    id: draft.id as string,
    email: `${record}/pdf/return-slip/email`,
  };
}

const send = (
  s: UnitScene,
  url: string,
  body: Record<string, unknown>,
  as = s.owner,
) =>
  s.request(as, "POST", url, {
    to: ["bo@customer.example"],
    subject: "Your return slip",
    message: "Hello Bo",
    ...body,
  });

describe("emailing a return slip", () => {
  it("starts with the contact, sends with copies and notes it in the history", async () => {
    const { s, id, email } = await slipScene();
    const draft = await s.ok(s.owner, "GET", email);
    expect(draft).toMatchObject({
      available: true,
      to: ["bo@customer.example"],
      lastSent: null,
    });
    expect(`${draft.subject} ${draft.message}`).not.toMatch(
      /service:|records:/,
    );
    expect(draft.message).toContain("Bo");

    const sent = await send(s, email, {
      cc: ["Ann@Customer.example", "bo@customer.example"],
    });
    expect(sent.status, sent.text).toBe(200);
    expect(sent.json).toEqual({ sent: true, to: "bo@customer.example" });
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const [mail] = sentSupplierOrderEmails;
    expect(mail).toMatchObject({
      to: "bo@customer.example",
      cc: "ann@customer.example",
      subject: "Your return slip",
    });
    expect(mail?.attachments[0]?.filename).toMatch(/return-slip.*\.pdf$/);
    expect(await s.history("service_return", id)).toContain("document_emailed");
    expect((await s.ok(s.owner, "GET", email)).lastSent).toMatchObject({
      to: "bo@customer.example",
    });

    // The same people a moment later: asked first.
    const again = await send(s, email, {});
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.json)).toContain("recently_sent");
    const asked = await send(s, email, {
      acknowledgedWarnings: ["recently_sent"],
    });
    expect(asked.status, asked.text).toBe(200);
    expect(sentSupplierOrderEmails).toHaveLength(2);
  });

  it("sends nothing and notes nothing when the mail server refuses", async () => {
    const { s, id, email } = await slipScene();
    setSupplierOrderEmailFails(true);
    const failed = await send(s, email, {});
    expect(failed.status).toBe(502);
    expect(await s.history("service_return", id)).not.toContain(
      "document_emailed",
    );
  });

  it("asks for email to be set up", async () => {
    const { s, email } = await slipScene();
    setSmtpConfiguredForTests(false);
    expect((await s.ok(s.owner, "GET", email)).available).toBe(false);
    expect((await send(s, email, {})).status).toBe(422);
  });

  it("needs the right to change the return, and an emailable document", async () => {
    const { s, id, email } = await slipScene();
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    expect((await s.request(viewer, "GET", email)).status).toBe(403);
    expect((await send(s, email, {}, viewer)).status).toBe(403);
    expect(sentSupplierOrderEmails).toHaveLength(0);

    const unknown = email.replace(id, "missing-return");
    expect((await s.request(s.owner, "GET", unknown)).status).toBe(404);
    const notEmailable = email.replace("/return-slip/", "/other/");
    expect((await s.request(s.owner, "GET", notEmailable)).status).toBe(404);
  });

  it("refuses a bad address and a two-line subject", async () => {
    const { s, email } = await slipScene();
    expect((await send(s, email, { cc: ["not an address"] })).status).toBe(400);
    expect((await send(s, email, { subject: "a\nb" })).status).toBe(400);
  });
});
