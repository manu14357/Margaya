import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as email from "@margaya/email";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerContactTable,
  customerSharedFileTable,
  notificationTable,
  projectMemberTable,
  recordAttachmentTable,
  serviceSettingsTable,
  shareLinkTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { putPrivateObject } from "../../apps/api/src/storage/s3";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { withoutIds } from "./helpers/leaks";
import { type Json, tokenOf } from "./helpers/purchasing";
import { jobScene } from "./helpers/service-jobs";

// What a customer reaches of a job without signing in: the estimate that was
// sent, answered once, and the status page. And the emails that carry the
// links.

let storageDir = "";

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-service-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

const LINES = [
  { kind: "labour", description: "Labour", quantity: "2", unitPrice: "85" },
  { kind: "part", description: "Seal", quantity: "1", unitPrice: "12.50" },
];

async function estimated(options?: Parameters<typeof jobScene>[0]) {
  const s = await jobScene(options);
  const made = await s.job({
    problem: "Leaks",
    assigneeIds: [s.member.id],
  });
  await s.does(made.id, "PUT estimate", { lines: LINES });
  const send = async (body: Json = {}): Promise<string> =>
    (await s.does(made.id, "estimate/send", body)).url;
  return { ...s, id: made.id, made, send };
}
const yes = { answer: "approved", name: "Bo Buyer", note: "Go ahead" };

describe("the estimate's link", () => {
  it("shows what was sent and takes one answer", async () => {
    const s = await estimated();
    const { id } = s;
    const url = await s.send();
    const shown = await s.open(url, "estimate");
    expect(shown.status, shown.text).toBe(200);
    expect(shown.json).toMatchObject({
      number: s.made.number,
      status: "open",
      canAnswer: true,
      problem: "Leaks",
      currency: "USD",
      subtotal: "182.5",
      tax: "15.06",
      total: "197.56",
      answer: null,
    });
    expect(shown.headers.get("cache-control")).toContain("no-store");
    expect(shown.text).not.toContain("INTERNAL");
    expect(shown.text).not.toContain(id);
    expect((await s.open(url, "estimate/pdf")).status).toBe(200);

    // While the customer has it, its lines don't move.
    expect((await s.act(id, "PUT estimate", { lines: [] })).status).toBe(409);

    expect(
      (await s.open(url, "estimate/answer", "POST", { ...yes, name: " " }))
        .status,
    ).toBe(400);
    const both = await Promise.all([
      s.open(url, "estimate/answer", "POST", yes),
      s.open(url, "estimate/answer", "POST", { ...yes, answer: "declined" }),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    const answered = await s.open(url, "estimate");
    const answer = both[0]?.status === 200 ? "approved" : "declined";
    expect(answered.json).toMatchObject({
      status: answer,
      canAnswer: false,
      answer: { name: "Bo Buyer", note: "Go ahead" },
    });
    const job = await s.get(id);
    expect(job.estimate).toMatchObject({
      status: answer,
      answeredByName: "Bo Buyer",
      recordedBy: null,
    });
    const told = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "service_estimate_answered"));
    expect(told.map((row) => row.userId).sort()).toEqual(
      [s.owner.id, s.member.id].sort(),
    );
    expect(withoutIds(JSON.stringify(told))).not.toContain("182");
  });

  it("gives one neutral 404 to every link that is not good", async () => {
    const s = await estimated();
    const { id } = s;
    const url = await s.send();
    const unknown = await s.open("https://x/not-a-token", "estimate");
    expect(unknown.status).toBe(404);
    const neutral = unknown.text;
    const refused = async (link: string, at: string, body?: Json) => {
      const res = await s.open(link, at, body ? "POST" : "GET", body);
      expect(res.status, `${at}: ${res.text}`).toBe(404);
      expect(res.text).toBe(neutral);
    };
    // Another kind of page.
    await refused(url, "service-job");
    await refused(url, "portal");
    // Sent again: the first link is off.
    const again = await s.act(id, "estimate/send", {});
    expect(again.status).toBe(409);
    const second = await s.send({ acknowledgedWarnings: ["recently_sent"] });
    await refused(url, "estimate");
    await refused(url, "estimate/answer", yes);
    expect((await s.open(second, "estimate")).status).toBe(200);
    // Over.
    await db
      .update(shareLinkTable)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    await refused(second, "estimate");
    await refused(second, "estimate/pdf");
    await db
      .update(shareLinkTable)
      .set({ expiresAt: new Date(Date.now() + 86_400_000) });
    // Taken back to change it.
    await s.does(id, "estimate/revise");
    await refused(second, "estimate/answer", yes);
    const third = await s.send();
    await s.appOff("service");
    await refused(third, "estimate");
  });

  it("closes with the job", async () => {
    const s = await estimated();
    const url = await s.send();
    await s.does(s.id, "complete", {
      resolution: "Done",
      acknowledgedWarnings: ["estimate_open"],
    });
    expect((await s.open(url, "estimate")).json).toMatchObject({
      status: "closed",
      canAnswer: false,
    });
    expect((await s.open(url, "estimate/answer", "POST", yes)).status).toBe(
      409,
    );
    const other = await s.job();
    await s.does(other.id, "PUT estimate", { lines: LINES });
    const { url: second } = await s.does(other.id, "estimate/send", {});
    await s.does(other.id, "cancel", { reason: "No" });
    expect((await s.open(second, "estimate")).status).toBe(404);
  });

  it("keeps the words we wrote down ourselves to us", async () => {
    const s = await estimated();
    const url = await s.send();
    await s.does(s.id, "estimate/answer", {
      answer: "declined",
      name: "Bo Buyer",
      note: "Thinks we are too expensive",
    });
    const page = await s.open(url, "estimate");
    expect(page.json).toMatchObject({
      status: "declined",
      answer: { name: "Bo Buyer", note: null },
    });
    expect((await s.get(s.id)).estimate.recordedBy).toMatchObject({
      id: s.owner.id,
    });
  });

  it("limits how often one link writes", async () => {
    const s = await estimated();
    const url = await s.send();
    const statuses: number[] = [];
    for (let index = 0; index < 14; index++) {
      statuses.push((await s.open(url, "estimate/answer", "POST", yes)).status);
    }
    expect(statuses).toContain(429);
  });

  it("emails the PDF, and stays sent when the mail fails", async () => {
    const s = await estimated();
    const send = vi
      .spyOn(email, "sendSupplierOrderEmail")
      .mockResolvedValue({ success: true } as never);
    vi.spyOn(email, "isSmtpConfigured").mockReturnValue(true);
    const draft = await s.does(s.id, "GET estimate/email");
    expect(draft).toMatchObject({
      available: true,
      to: ["bo@customer.example"],
    });
    const sent = await s.does(s.id, "estimate/send", { to: draft.to });
    expect(sent.emailed).toBe(true);
    const [to, , data, options] = send.mock.calls[0] ?? [];
    expect(to).toEqual("bo@customer.example");
    expect(JSON.stringify(data)).toContain(tokenOf(sent.url));
    expect((options as Json).attachments).toHaveLength(1);
    send.mockResolvedValue({ success: false, reason: "down" } as never);
    await s.does(s.id, "estimate/revise");
    const failed = await s.does(s.id, "estimate/send", { to: draft.to });
    expect(failed.emailed).toBe(false);
    expect((await s.open(failed.url, "estimate")).status).toBe(200);
  });
});

describe("the status page", () => {
  const share = async (
    s: Awaited<ReturnType<typeof estimated>>,
    as = s.owner,
  ) =>
    s.request(as, "POST", `/workspace/${s.workspaceId}/share-links`, {
      recordType: "service_job",
      recordId: s.id,
      kind: "service_status",
    });

  it("shows how it stands, the message and this job's shared files only", async () => {
    const s = await estimated();
    expect((await share(s, s.viewer)).status).toBe(403);
    const made = await share(s);
    expect(made.status, made.text).toBeLessThan(300);
    const { url } = made.json;
    await s.does(s.id, "hold", { reason: "SECRET-REASON" });
    await s.does(s.id, "PATCH ", { customerMessage: "We wait for a part" });
    const file = async (recordId: string, name: string) => {
      await putPrivateObject(
        `test/${name}`,
        new TextEncoder().encode(name),
        "application/pdf",
      );
      const [row] = await db
        .insert(recordAttachmentTable)
        .values({
          workspaceId: s.workspaceId,
          recordType: "service_job",
          recordId,
          objectKey: `test/${name}`,
          fileName: name,
          mimeType: "application/pdf",
          size: name.length,
        })
        .returning();
      const [mark] = await db
        .insert(customerSharedFileTable)
        .values({
          workspaceId: s.workspaceId,
          customerId: s.acme,
          recordType: "service_job",
          recordId,
          fileKind: "record_file",
          fileId: row?.id ?? "",
        })
        .returning();
      return mark?.id ?? "";
    };
    const other = await s.job({ title: "Another job" });
    const own = await file(s.id, "own.pdf");
    const others = await file(other.id, "others.pdf");
    const page = await s.open(url, "service-job");
    expect(page.status, page.text).toBe(200);
    expect(page.json).toMatchObject({
      number: s.made.number,
      status: "on_hold",
      message: "We wait for a part",
      customerName: "Acme",
      files: [{ id: own, name: "own.pdf", type: "pdf" }],
    });
    for (const secret of [
      "SECRET-REASON",
      "Pump is leaking",
      // Quoted, as a value: a random id may hold the digits.
      '"12.5',
      '"85',
      s.id,
      s.member.name,
    ]) {
      expect(page.text).not.toContain(secret);
    }
    const bytes = await s.open(url, `service-job/files/${own}`);
    expect(bytes.status).toBe(200);
    expect(bytes.headers.get("content-disposition")).toContain("attachment");
    expect((await s.open(url, `service-job/files/${others}`)).status).toBe(404);
    expect((await s.open(url, "estimate")).status).toBe(404);
    await s.does(s.id, "cancel", { reason: "No" });
    expect((await s.open(url, "service-job")).status).toBe(404);
    expect((await share(s)).status).toBeGreaterThanOrEqual(400);
  });

  it("rechecks its maker's rights and sight at every open", async () => {
    const s = await estimated();
    const made = await share(s, s.member);
    expect(made.status, made.text).toBe(201);
    const { url } = made.json;
    expect((await s.open(url, "service-job")).status).toBe(200);
    const missing = await s.open(
      "https://x.example/s/not-a-token-not-a-token-not-a-token",
      "service-job",
    );
    // The project goes out of the maker's sight: the neutral 404.
    await s.hideProject();
    const hidden = await s.open(url, "service-job");
    expect(hidden.status).toBe(404);
    expect(hidden.text).toBe(missing.text);
    await db
      .insert(projectMemberTable)
      .values({ projectId: s.projectId, userId: s.member.id, role: "member" });
    expect((await s.open(url, "service-job")).status).toBe(200);
    // A project role that can't update jobs stops it again.
    await db
      .update(projectMemberTable)
      .set({ role: "viewer" })
      .where(eq(projectMemberTable.userId, s.member.id));
    expect((await s.open(url, "service-job")).status).toBe(404);
  });

  it("stops the estimate's link once its sender may not bill", async () => {
    const s = await estimated();
    const url = await s.send();
    expect((await s.open(url, "estimate")).status).toBe(200);
    // The owner who sent it becomes a plain member: no service_job:bill.
    await db
      .update(workspaceUserTable)
      .set({ role: "member" })
      .where(eq(workspaceUserTable.userId, s.owner.id));
    expect((await s.open(url, "estimate")).status).toBe(404);
    expect((await s.open(url, "estimate/answer", "POST", yes)).status).toBe(
      404,
    );
  });

  it("makes no estimate link, and none of a job you can't see", async () => {
    const s = await estimated();
    const wrong = await s.request(
      s.owner,
      "POST",
      `/workspace/${s.workspaceId}/share-links`,
      {
        recordType: "service_job",
        recordId: s.id,
        kind: "service_estimate",
      },
    );
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    await s.hideProject();
    expect((await share(s, s.member)).status).toBe(404);
  });

  it("follows the project role in a restricted project", async () => {
    const s = await estimated();
    await s.hideProject();
    await db
      .insert(projectMemberTable)
      .values({ projectId: s.projectId, userId: s.member.id, role: "viewer" });
    // A viewer of the project sees the job's links but shares nothing.
    expect((await share(s, s.member)).status).toBe(403);
    const listed = await s.request(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/share-links?recordType=service_job&recordId=${s.id}`,
    );
    expect(listed.status, listed.text).toBe(200);
    await db
      .update(projectMemberTable)
      .set({ role: "member" })
      .where(eq(projectMemberTable.userId, s.member.id));
    expect((await share(s, s.member)).status).toBe(201);
  });
});

describe("emails to the customer", () => {
  it("go once for a state, only when turned on and somebody is named", async () => {
    const s = await jobScene();
    const send = vi
      .spyOn(email, "sendSupplierOrderEmail")
      .mockResolvedValue({ success: true } as never);
    vi.spyOn(email, "isSmtpConfigured").mockReturnValue(true);
    const [contact] = await db
      .select()
      .from(customerContactTable)
      .where(eq(customerContactTable.customerId, s.acme));
    const { id } = await s.job({ contactId: contact?.id });
    await s.does(id, "start");
    expect(send).not.toHaveBeenCalled();
    await db
      .update(serviceSettingsTable)
      .set({ emailCustomers: true })
      .where(eq(serviceSettingsTable.workspaceId, s.workspaceId));
    await s.does(id, "hold", { reason: "SECRET-REASON" });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await s.does(id, "resume");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await s.does(id, "hold", {});
    await s.does(id, "resume");
    await s.does(id, "complete", { resolution: "Done" });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(JSON.stringify(send.mock.calls)).not.toContain("SECRET-REASON");
    const mail = (send.mock.calls[2] ?? [])[2] as Json | undefined;
    const page = await s.open(mail?.link.url ?? "", "service-job");
    expect(page.json.status).toBe("completed");
    const quiet = await s.job({ contactId: null });
    await s.does(quiet.id, "start");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(send).toHaveBeenCalledTimes(3);
  });
});
