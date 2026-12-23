import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  accountTable,
  itemMethodTable,
  itemTable,
  printJobTable,
  recordSignatureTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { printTransport } from "../../apps/api/src/printing/transport";
import { hashPassword } from "../../apps/api/src/utils/password-hash";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { createApiKey } from "./helpers/api-keys";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { jobScene } from "./helpers/service-jobs";

// Electronic signatures and printing end to end: the
// signature settings per role, a change request release that asks for the
// password and keeps who signed with the content hash, the reverse (off:
// nothing asked, nothing stored), and printing's allow-list, printers,
// label designs, print queue, label files and PDF layouts per role.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

const PASSWORD = "D-sign-pass!2026";
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const ALL_WARNINGS = [
  "change_request.draft_unchanged",
  "change_request.base_changed",
  "change_request.new_part_without_method",
  "change_request.no_cutover",
  "change_request.item_in_other_change",
  "change_request.source_not_current",
  "change_request.parents_keep_old",
  "change_request.draft_empty",
  "change_request.open_subtasks",
];

beforeEach(async () => {
  await resetTestDatabase();
  vi.restoreAllMocks();
});

async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 5_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

async function givePassword(user: User) {
  const now = new Date();
  await db.insert(accountTable).values({
    id: randomUUID(),
    accountId: user.id,
    providerId: "credential",
    userId: user.id,
    password: await hashPassword(PASSWORD),
    createdAt: now,
    updatedAt: now,
  });
}

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = (await addWorkspaceMember(workspace.id, "admin")) as User;
  const member = (await addWorkspaceMember(workspace.id, "member")) as User;
  const viewer = (await addWorkspaceMember(workspace.id, "viewer")) as User;
  await givePassword(owner as User);
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "items",
    enabled: true,
    enabledBy: owner.id,
  });
  const [each] = await db
    .insert(unitTable)
    .values({
      workspaceId: workspace.id,
      code: "ea",
      name: "Each",
      dimension: "count",
    })
    .returning();
  if (!each) throw new Error("no unit");
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId: workspace.id,
      number: "D-00001",
      kind: "part",
      name: "D bracket",
      unitId: each.id,
      supply: "make",
      revisionStatus: "released",
    })
    .returning();
  if (!item) throw new Error("no item");
  await db.insert(itemMethodTable).values({
    workspaceId: workspace.id,
    itemId: item.id,
    version: 1,
    status: "active",
  });

  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const ok = async <T = Json>(
    response: Response | Promise<Response>,
    status = 200,
  ): Promise<T> => {
    const res = await response;
    if (res.status !== status) {
      throw new Error(`${res.status}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  };
  const sig = (as: User, method: string, path: string, body?: unknown) =>
    request(as, method, `/signatures/workspace/${workspace.id}${path}`, body);
  const pr = (as: User, method: string, path: string, body?: unknown) =>
    request(as, method, `/printing/workspace/${workspace.id}${path}`, body);

  return {
    owner: owner as User,
    admin,
    member,
    viewer,
    workspace,
    item,
    request,
    ok,
    sig,
    pr,
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** A change request on the item, approved through its task's approval. */
async function approvedChange(s: Scene) {
  const change = await s.ok(
    s.request(s.owner, "POST", `/change-request/workspace/${s.workspace.id}`, {
      title: "D stronger bracket",
      reason: "Cracks under load",
      items: [{ itemId: s.item.id, changeType: "version" }],
    }),
    201,
  );
  await s.ok(
    s.request(s.owner, "POST", `/change-request/${change.id}/stage`, {
      action: "submit",
      expectedStage: "draft",
      approval: { approverIds: [s.member.id], reason: "Please review" },
    }),
  );
  const current = await s.ok(
    s.request(s.owner, "GET", `/change-request/${change.id}`),
  );
  await s.ok(
    s.request(
      s.member,
      "POST",
      `/task-approval/task/${current.taskId}/decision`,
      { requestId: current.approval.requestId, decision: "approved" },
    ),
  );
  const stage = await eventually(
    async () =>
      (await s.ok(s.request(s.owner, "GET", `/change-request/${change.id}`)))
        .stage as string,
    (value) => value === "approved",
  );
  expect(stage).toBe("approved");
  return change.id as string;
}

const release = (s: Scene, id: string, key: string, signature?: Json) =>
  s.request(s.owner, "POST", `/change-request/${id}/release`, {
    expectedStage: "approved",
    acknowledgedWarnings: ALL_WARNINGS,
    idempotencyKey: key,
    ...(signature ? { signature } : {}),
  });

async function signaturesOf(recordId: string) {
  return db
    .select()
    .from(recordSignatureTable)
    .where(eq(recordSignatureTable.recordId, recordId));
}

describe("signature settings", () => {
  it("lets every member read them and only admins change them", async () => {
    const s = await scene();
    const read = await s.ok(s.sig(s.member, "GET", "/settings"));
    expect(read.kinds.every((kind: Json) => kind.required === false)).toBe(
      true,
    );
    expect(
      (
        await s.sig(s.member, "PUT", "/settings", {
          kinds: ["change_request"],
        })
      ).status,
    ).toBe(403);
    const saved = await s.ok(
      s.sig(s.admin, "PUT", "/settings", { kinds: ["change_request"] }),
    );
    expect(
      saved.kinds.find((kind: Json) => kind.kind === "change_request").required,
    ).toBe(true);
    expect(
      (await s.sig(s.admin, "PUT", "/settings", { kinds: ["nope"] })).status,
    ).toBe(400);
    const off = await s.ok(s.sig(s.admin, "PUT", "/settings", { kinds: [] }));
    expect(off.kinds.some((kind: Json) => kind.required)).toBe(false);
  });
});

describe("my signature picture", () => {
  it("is mine to upload, see and remove", async () => {
    const s = await scene();
    const file = (as: User) =>
      s.request(as, "GET", "/signatures/me/image/file");
    expect((await file(s.member)).status).toBe(404);
    const bad = await s.request(s.member, "PUT", "/signatures/me/image", {
      contentType: "image/png",
      data: "bm90IGEgcG5n",
    });
    expect(bad.status).toBe(400);
    const saved = await s.ok(
      s.request(s.member, "PUT", "/signatures/me/image", {
        contentType: "image/png",
        data: PNG,
      }),
    );
    expect(saved.image).toMatchObject({ mimeType: "image/png" });
    const shown = await file(s.member);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await shown.arrayBuffer()).toString("base64")).toBe(PNG);
    // Not even the owner of the workspace gets someone else's.
    expect((await file(s.owner)).status).toBe(404);

    // A key acts for the person, but the picture asks for the person.
    const key = await createApiKey(s.member);
    vi.restoreAllMocks();
    const withKey = await createApp().app.request(
      "/api/signatures/me/image/file",
      { headers: key.headers },
    );
    expect(withKey.status).toBe(403);
    await s.ok(s.request(s.member, "DELETE", "/signatures/me/image"));
    expect((await file(s.member)).status).toBe(404);
  });
});

describe("signing a change request release", () => {
  it("asks for the password, refuses a wrong one and keeps who signed", async () => {
    const s = await scene();
    await s.ok(
      s.sig(s.owner, "PUT", "/settings", { kinds: ["change_request"] }),
    );
    const id = await approvedChange(s);

    const missing = await release(s, id, "d-sign-key-0001");
    expect(missing.status).toBe(400);
    expect((await missing.json()).code).toBe("SIGNATURE_REQUIRED");

    const meaning = await release(s, id, "d-sign-key-0002", {
      password: PASSWORD,
      meaning: "reviewed",
    });
    expect(meaning.status).toBe(400);
    expect((await meaning.json()).code).toBe("SIGNATURE_MEANING");

    const wrong = await release(s, id, "d-sign-key-0003", {
      password: "not-the-password",
      meaning: "released",
    });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).code).toBe("SIGNATURE_INVALID");
    const still = await s.ok(
      s.request(s.owner, "GET", `/change-request/${id}`),
    );
    expect(still.stage).toBe("approved");
    expect(await signaturesOf(id)).toHaveLength(0);

    await s.ok(
      release(s, id, "d-sign-key-0004", {
        password: PASSWORD,
        meaning: "released",
        comment: "D checked",
      }),
    );
    const rows = await signaturesOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "change_request",
      recordType: "change_request",
      meaning: "released",
      userId: s.owner.id,
      method: "password",
      comment: "D checked",
    });
    expect(rows[0]?.contentHash).toMatch(/^[0-9a-f]{64}$/);

    // Any reader of the record sees the list; the hash, never the password.
    const list = await s.ok(
      s.sig(s.viewer, "GET", `/records/change_request/${id}`),
    );
    expect(list.signatures).toHaveLength(1);
    expect(list.signatures[0].meaning).toBe("released");
    expect(JSON.stringify(list)).not.toContain(PASSWORD);
    expect(
      (await s.sig(s.viewer, "GET", `/records/change_request/${randomUUID()}`))
        .status,
    ).toBe(404);
  });

  it("refuses a signer without a password", async () => {
    const s = await scene();
    await s.ok(
      s.sig(s.owner, "PUT", "/settings", { kinds: ["change_request"] }),
    );
    const id = await approvedChange(s);
    await db
      .delete(accountTable)
      .where(
        and(
          eq(accountTable.userId, s.owner.id),
          eq(accountTable.providerId, "credential"),
        ),
      );
    const res = await release(s, id, "d-nopass-key-01", {
      password: PASSWORD,
      meaning: "released",
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("SIGNATURE_NO_PASSWORD");
  });

  it("asks nothing and stores nothing while the setting is off", async () => {
    const s = await scene();
    const id = await approvedChange(s);
    await s.ok(release(s, id, "d-off-key-00001"));
    expect(await signaturesOf(id)).toHaveLength(0);
  });
});

describe("printing", () => {
  const printer = {
    name: "D dock printer",
    host: "10.0.0.25",
    port: 9100,
    dpi: 203,
    labelKinds: [],
  };

  it("keeps the allow-list and printers to admins and checks hosts", async () => {
    const s = await scene();
    expect((await s.pr(s.viewer, "GET", "/printers")).status).toBe(200);
    expect(
      (
        await s.pr(s.member, "PUT", "/settings", {
          allowedHosts: ["10.0.0.25"],
        })
      ).status,
    ).toBe(403);
    expect((await s.pr(s.member, "POST", "/printers", printer)).status).toBe(
      403,
    );
    const blocked = await s.pr(s.admin, "POST", "/printers", printer);
    expect(blocked.status).toBe(422);
    expect(await blocked.text()).toContain("HOST_NOT_ALLOWED");

    await s.ok(
      s.pr(s.admin, "PUT", "/settings", { allowedHosts: ["10.0.0.25"] }),
    );
    const created = await s.ok(s.pr(s.admin, "POST", "/printers", printer));
    expect(created).toMatchObject({ name: "D dock printer", allowed: true });

    // Taking the host off the list leaves the printer, marked not allowed.
    await s.ok(s.pr(s.admin, "PUT", "/settings", { allowedHosts: [] }));
    const list = await s.ok(s.pr(s.member, "GET", "/printers"));
    expect(list.printers[0].allowed).toBe(false);

    // Addresses on the network are only for those who set printers up.
    expect(list.printers[0]).toMatchObject({ host: null, port: null });
    expect((await s.pr(s.member, "GET", "/settings")).status).toBe(403);
    expect((await s.pr(s.viewer, "GET", "/settings")).status).toBe(403);
    const full = await s.ok(s.pr(s.admin, "GET", "/printers"));
    expect(full.printers[0]).toMatchObject({ host: "10.0.0.25", port: 9100 });

    expect(
      (await s.pr(s.member, "DELETE", `/printers/${created.id}`)).status,
    ).toBe(403);
    await s.ok(s.pr(s.admin, "DELETE", `/printers/${created.id}`));
    expect((await s.ok(s.pr(s.admin, "GET", "/printers"))).printers).toEqual(
      [],
    );
  });

  it("never takes the server itself, metadata or other ports", async () => {
    const s = await scene();
    const code = async (response: Response) => {
      expect(response.status).toBe(422);
      return (await response.json()).code;
    };
    for (const host of [
      "127.0.0.1",
      "localhost",
      "169.254.169.254",
      "[::1]",
      "[::ffff:127.0.0.1]",
    ]) {
      expect(
        await code(
          await s.pr(s.admin, "PUT", "/settings", { allowedHosts: [host] }),
        ),
        host,
      ).toBe("HOST_REFUSED");
    }
    expect(
      await code(
        await s.pr(s.admin, "PUT", "/settings", {
          allowedHosts: ["10.0.0.25:22"],
        }),
      ),
    ).toBe("PORT_REFUSED");
    expect(
      await code(
        await s.pr(s.admin, "POST", "/printers", { ...printer, port: 5432 }),
      ),
    ).toBe("PORT_REFUSED");
  });

  it("designs labels as admin and lets members only read them", async () => {
    const s = await scene();
    expect(
      (
        await s.pr(s.member, "POST", "/label-templates", {
          name: "D item label",
          kind: "item",
        })
      ).status,
    ).toBe(403);
    const first = await s.ok(
      s.pr(s.admin, "POST", "/label-templates", {
        name: "D item label",
        kind: "item",
      }),
    );
    expect(first.elements.length).toBeGreaterThan(0);
    const second = await s.ok(
      s.pr(s.admin, "POST", "/label-templates", {
        name: "D small item label",
        kind: "item",
        widthMm: 50,
        heightMm: 25,
        elements: [
          {
            id: "a",
            type: "field",
            field: "number",
            x: 2,
            y: 2,
            w: 40,
            h: 6,
            size: 10,
          },
        ],
      }),
    );
    await s.ok(
      s.pr(s.admin, "PATCH", `/label-templates/${second.id}`, {
        isDefault: true,
      }),
    );
    const list = await s.ok(s.pr(s.member, "GET", "/label-templates"));
    const defaults = list.templates.filter((row: Json) => row.isDefault);
    expect(defaults.map((row: Json) => row.id)).toEqual([second.id]);

    expect(
      (await s.pr(s.member, "DELETE", `/label-templates/${second.id}`)).status,
    ).toBe(403);
    await s.ok(s.pr(s.admin, "DELETE", `/label-templates/${second.id}`));
    const after = await s.ok(s.pr(s.admin, "GET", "/label-templates"));
    expect(after.templates.map((row: Json) => row.id)).toEqual([first.id]);
  });

  it("downloads a label as PDF or ZPL for anyone who can read the item", async () => {
    const s = await scene();
    const pdf = await s.pr(s.viewer, "GET", `/labels/item/${s.item.id}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
    const zpl = await s.pr(
      s.viewer,
      "GET",
      `/labels/item/${s.item.id}?format=zpl&copies=2`,
    );
    expect(zpl.status).toBe(200);
    const text = await zpl.text();
    expect(text).toContain("^XA");
    expect(text).toContain("D-00001");
    expect(text).toContain("^PQ2");
    expect(
      (await s.pr(s.viewer, "GET", `/labels/item/${randomUUID()}`)).status,
    ).toBe(404);
  });

  it("prints through the routed printer, queues a failure and retries it", async () => {
    const s = await scene();
    await s.ok(
      s.pr(s.admin, "PUT", "/settings", { allowedHosts: ["10.0.0.25"] }),
    );
    const noPrinter = await s.pr(s.member, "POST", "/print", {
      kind: "item",
      recordId: s.item.id,
    });
    expect(noPrinter.status).toBe(409);
    expect((await noPrinter.json()).code).toBe("NO_PRINTER");

    await s.ok(s.pr(s.admin, "POST", "/printers", printer));
    const options = await s.ok(
      s.pr(s.viewer, "GET", "/print-options?kind=item"),
    );
    expect(options.printers).toHaveLength(1);

    const send = vi
      .spyOn(printTransport, "send")
      .mockRejectedValueOnce(new Error("ECONNREFUSED"))
      .mockResolvedValue(undefined);
    const failed = await s.ok(
      s.pr(s.member, "POST", "/print", { kind: "item", recordId: s.item.id }),
    );
    expect(failed.status).toBe("failed");
    // One answer for every network failure, never the raw code.
    expect(failed.error).toBe("PRINTER_UNREACHABLE");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ host: "10.0.0.25", port: 9100 }),
    );

    // Someone else's job is theirs to retry (or an admin's).
    expect(
      (await s.pr(s.viewer, "POST", `/jobs/${failed.id}/retry`)).status,
    ).toBe(403);
    const retried = await s.ok(
      s.pr(s.member, "POST", `/jobs/${failed.id}/retry`),
    );
    expect(retried).toMatchObject({ status: "printed", attempts: 2 });
    // A printed job is not sent again.
    expect(
      (await s.pr(s.member, "POST", `/jobs/${failed.id}/retry`)).status,
    ).toBe(409);

    const jobs = await s.ok(s.pr(s.member, "GET", "/jobs"));
    expect(jobs.jobs[0]).not.toHaveProperty("payload");
    // The queue is your own; admins see everyone's.
    expect(jobs.jobs).toHaveLength(1);
    expect((await s.ok(s.pr(s.viewer, "GET", "/jobs"))).jobs).toEqual([]);
    expect((await s.ok(s.pr(s.admin, "GET", "/jobs"))).jobs).toHaveLength(1);
    const [row] = await db
      .select({ payload: printJobTable.payload })
      .from(printJobTable)
      .where(eq(printJobTable.id, failed.id));
    expect(row?.payload).toContain("D-00001");
  });

  it("sends a test label to a printer, for those who set printers up", async () => {
    const s = await scene();
    const { pr, workspace } = s;
    await s.ok(
      pr(s.admin, "PUT", "/settings", { allowedHosts: ["10.0.0.25"] }),
    );
    const made = await s.ok(pr(s.admin, "POST", "/printers", printer));
    const test = (as: User, printerId: string, workspaceId = workspace.id) =>
      s.request(
        as,
        "POST",
        `/printing/workspace/${workspaceId}/printers/${printerId}/test`,
      );
    const send = vi.spyOn(printTransport, "send").mockResolvedValue(undefined);
    expect((await test(s.member, made.id)).status).toBe(403);
    const { user: outsider, workspace: theirs } = await createWorkspaceMember({
      role: "owner",
    });
    expect((await test(outsider, made.id)).status).toBe(403);
    expect((await test(outsider, made.id, theirs.id)).status).toBe(404);
    expect(send).not.toHaveBeenCalled();

    const job = await s.ok(test(s.admin, made.id));
    expect(job).toMatchObject({ status: "printed", recordLabel: made.name });
    expect(send).toHaveBeenCalledTimes(1);
    const [row] = await db
      .select()
      .from(printJobTable)
      .where(eq(printJobTable.id, job.id));
    expect(row?.payload).toContain(made.name);

    // Off the list again: nothing leaves, and the queue says why.
    await s.ok(pr(s.admin, "PUT", "/settings", { allowedHosts: [] }));
    const refused = await s.ok(test(s.admin, made.id));
    expect(refused.status).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps a logo and a watermark for PDFs, each on its own", async () => {
    const s = await scene();
    const logo = (
      as: User,
      method: string,
      query = "",
      body?: unknown,
      workspaceId = s.workspace.id,
    ) =>
      s.request(
        as,
        method,
        `/printing/workspace/${workspaceId}/pdf-templates/logo${query}`,
        body,
      );
    const picture = { contentType: "image/png", data: PNG };
    expect((await logo(s.viewer, "GET")).status).toBe(404);
    expect((await logo(s.member, "PUT", "", picture)).status).toBe(403);
    for (const body of [
      { contentType: "image/png", data: "bm90IGEgcG5n" },
      { contentType: "image/jpeg", data: PNG },
      { contentType: "image/svg+xml", data: PNG },
    ]) {
      expect((await logo(s.admin, "PUT", "", body)).status).toBe(400);
    }
    await s.ok(logo(s.admin, "PUT", "", picture));
    await s.ok(logo(s.admin, "PUT", "?slot=watermark", picture));
    const shown = await logo(s.viewer, "GET");
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await shown.arrayBuffer()).toString("base64")).toBe(PNG);

    const { user: outsider, workspace: theirs } = await createWorkspaceMember({
      role: "owner",
    });
    expect((await logo(outsider, "GET")).status).toBe(403);
    expect((await logo(outsider, "DELETE")).status).toBe(403);
    expect((await logo(outsider, "GET", "", undefined, theirs.id)).status).toBe(
      404,
    );
    expect((await logo(s.member, "DELETE")).status).toBe(403);
    await s.ok(logo(s.admin, "DELETE"));
    expect((await logo(s.viewer, "GET")).status).toBe(404);
    expect((await logo(s.viewer, "GET", "?slot=watermark")).status).toBe(200);
    await s.ok(logo(s.admin, "DELETE", "?slot=watermark"));
    expect((await logo(s.viewer, "GET", "?slot=watermark")).status).toBe(404);
  });

  it("previews only what the person may read: no estimate without prices", async () => {
    /** Lets viewers arrange layouts; `without` are rights they lack. */
    const layoutsFor = async (workspaceId: string, without: string[]) => {
      const permission = { ...defaultRolePayloads.viewer } as Record<
        string,
        unknown
      >;
      for (const resource of without) delete permission[resource];
      await db.insert(workspaceRoleTable).values({
        workspaceId,
        role: "viewer",
        permission: JSON.stringify({
          ...permission,
          printing: ["read", "manage"],
        }),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    };
    const settings = {
      accent: "slate",
      font: "sans",
      showLogo: true,
      headerText: null,
      footerText: null,
      hiddenSections: [],
      hiddenColumns: [],
    };

    const service = await jobScene();
    const job = await service.job();
    await layoutsFor(service.workspaceId, ["sales_price"]);
    const preview = (as: User, document: string) =>
      service.ok(
        as,
        "POST",
        `/printing/workspace/${service.workspaceId}/pdf-templates/${document}/preview`,
        { settings },
      );
    const priced = await preview(service.owner as User, "service_estimate");
    expect(priced.recordLabel).toBe(job.number);
    const plain = await preview(service.viewer as User, "service_estimate");
    expect(plain.recordLabel).toBeNull();
    // The job report prints no prices, so it stays the real one.
    const report = await preview(service.viewer as User, "service_report");
    expect(report.recordLabel).toBe(job.number);

    // A bill of materials needs its own right, as its download does.
    const s = await scene();
    await layoutsFor(s.workspace.id, ["item_method"]);
    const bom = (as: User) =>
      s.ok(s.pr(as, "POST", "/pdf-templates/bom/preview", { settings }));
    expect((await bom(s.owner)).recordLabel).toBe("D-00001");
    expect((await bom(s.viewer)).recordLabel).toBeNull();
  });

  it("keeps PDF layouts per workspace with a reset back to the default", async () => {
    const s = await scene();
    const list = await s.ok(s.pr(s.member, "GET", "/pdf-templates"));
    expect(list.defaultSettings.accent).toBe("slate");
    expect(
      (
        await s.pr(s.member, "POST", "/pdf-templates/default/preview", {
          settings: list.defaultSettings,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.pr(s.member, "PUT", "/pdf-templates/default", {
          ...list.defaultSettings,
          headerText: "D header",
        })
      ).status,
    ).toBe(403);
    const accent = list.accents.find((row: Json) => row.key !== "slate").key;
    const saved = await s.ok(
      s.pr(s.admin, "PUT", "/pdf-templates/default", {
        ...list.defaultSettings,
        accent,
        headerText: "D header",
      }),
    );
    expect(saved.defaultSettings).toMatchObject({
      accent,
      headerText: "D header",
    });
    const preview = await s.ok(
      s.pr(s.admin, "POST", "/pdf-templates/default/preview", {
        settings: saved.defaultSettings,
      }),
    );
    expect(Buffer.from(preview.pdf, "base64").subarray(0, 5).toString()).toBe(
      "%PDF-",
    );
    expect(
      (await s.pr(s.admin, "PUT", "/pdf-templates/nope", list.defaultSettings))
        .status,
    ).toBe(404);
    const reset = await s.ok(s.pr(s.admin, "DELETE", "/pdf-templates/default"));
    expect(reset.defaultSettings.headerText).toBeNull();
    expect(reset.defaultSettings.accent).toBe("slate");
  });
});
