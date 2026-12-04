import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  UPDATES_PER_ADDRESS_PER_DAY,
  updatesAddressKey,
  updatesPerAddress,
} from "../../apps/api/src/intake-form/service";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { intakeRow, intakeScene, json, settle } from "./helpers/intake";
import {
  sentIntakeReporterEmails,
  setSmtpConfiguredForTests,
} from "./mocks/email";

// Request forms on the floor: prefilled links (QR labels), photos on the
// public form, and the reporter's status link and status emails.

let storageDir: string;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  sentIntakeReporterEmails.length = 0;
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-form-files-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
  vi.stubEnv("S3_MAX_IMAGE_UPLOAD_BYTES", "");
});

afterEach(async () => {
  setSmtpConfiguredForTests(false);
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2, 3]);

async function formScene(photoField: "off" | "optional" | "required" = "off") {
  const scene = await intakeScene();
  const [asset] = await db
    .insert(schema.customFieldDefinitionTable)
    .values({ projectId: scene.project.id, name: "Asset", type: "text" })
    .returning();
  const [area] = await db
    .insert(schema.customFieldDefinitionTable)
    .values({
      projectId: scene.project.id,
      name: "Area",
      type: "dropdown",
      options: ["Press shop", "Dock"],
    })
    .returning();
  if (!asset || !area) throw new Error("fields");
  const saved = await scene.as(scene.admin)(
    `/intake-form/project/${scene.project.id}`,
    json("PUT", {
      enabled: true,
      emailField: "optional",
      customFieldIds: [asset.id, area.id],
      photoField,
    }),
  );
  expect(saved.status, await saved.clone().text()).toBe(200);
  const settings = (await saved.json()) as { path: string };
  const token = settings.path.split("/").pop() ?? "";

  const publicCall = (pathName: string, init?: RequestInit) => {
    mockAnonymousSession();
    return scene.app.request(`/api/public-form${pathName}`, init);
  };
  const submit = (body: Record<string, unknown>) =>
    publicCall(`/${token}`, json("POST", { elapsedMs: 5_000, ...body }));
  const submitWithFiles = (body: Record<string, unknown>, files: File[]) => {
    const form = new FormData();
    form.set("payload", JSON.stringify({ elapsedMs: 5_000, ...body }));
    for (const file of files) form.append("files", file);
    return publicCall(`/${token}/with-files`, { method: "POST", body: form });
  };
  const createPreset = (body: Record<string, unknown>) =>
    scene.as(scene.admin)(
      `/intake-form/project/${scene.project.id}/presets`,
      json("POST", body),
    );
  return {
    ...scene,
    token,
    asset,
    area,
    publicCall,
    submit,
    submitWithFiles,
    createPreset,
  };
}

async function itemByTitle(projectId: string, title: string) {
  const rows = await db
    .select({ item: schema.intakeItemTable })
    .from(schema.intakeItemTable)
    .innerJoin(
      schema.taskTable,
      eq(schema.taskTable.id, schema.intakeItemTable.taskId),
    )
    .where(eq(schema.intakeItemTable.projectId, projectId));
  const match = [];
  for (const row of rows) {
    const [task] = await db
      .select({ title: schema.taskTable.title })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, row.item.taskId));
    if (task?.title === title) match.push(row.item);
  }
  return match[0] ?? null;
}

async function fieldValues(taskId: string) {
  const rows = await db
    .select()
    .from(schema.customFieldValueTable)
    .where(eq(schema.customFieldValueTable.taskId, taskId));
  return Object.fromEntries(rows.map((row) => [row.fieldId, row.value]));
}

describe("prefilled form links", () => {
  it("checks preset values against the form's fields", async () => {
    const s = await formScene();
    expect(
      (await s.createPreset({ name: "X", values: { nope: "1" } })).status,
    ).toBe(400);
    expect(
      (
        await s.createPreset({
          name: "X",
          values: { [s.area.id]: "Roof" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.createPreset({
          name: "X",
          values: { [s.asset.id]: "Press 4" },
          lockedFieldIds: [s.area.id],
        })
      ).status,
    ).toBe(400);
  });

  it("is for project:share only", async () => {
    const s = await formScene();
    for (const user of [s.viewer, s.outsider]) {
      const response = await s.as(user)(
        `/intake-form/project/${s.project.id}/presets`,
        json("POST", { name: "Press 4", values: {} }),
      );
      expect([403, 404]).toContain(response.status);
    }
  });

  it("prefills the public form and enforces locked values on submit", async () => {
    const s = await formScene();
    const created = await s.createPreset({
      name: "Press 4",
      values: { [s.asset.id]: "Press 4", [s.area.id]: "Press shop" },
      lockedFieldIds: [s.asset.id],
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const preset = (await created.json()) as { id: string; path: string };
    expect(preset.path).toBe(`/request-form/${s.token}?preset=${preset.id}`);

    const form = await s.publicCall(`/${s.token}?preset=${preset.id}`);
    expect(form.status).toBe(200);
    expect((await form.json()).preset).toEqual({
      name: "Press 4",
      values: { [s.asset.id]: "Press 4", [s.area.id]: "Press shop" },
      lockedFieldIds: [s.asset.id],
    });

    const sent = await s.submit({
      title: "Guard loose",
      preset: preset.id,
      customFields: { [s.asset.id]: "Press 9", [s.area.id]: "Dock" },
    });
    expect(sent.status, await sent.clone().text()).toBe(200);
    const item = await itemByTitle(s.project.id, "Guard loose");
    expect(await fieldValues(item?.taskId ?? "")).toEqual({
      [s.asset.id]: "Press 4",
      [s.area.id]: "Dock",
    });
  });

  it("ignores a preset of another project", async () => {
    const s = await formScene();
    const other = await formScene();
    const created = await other.createPreset({
      name: "Theirs",
      values: { [other.asset.id]: "Line 1" },
      lockedFieldIds: [other.asset.id],
    });
    const preset = (await created.json()) as { id: string };
    const form = await s.publicCall(`/${s.token}?preset=${preset.id}`);
    expect((await form.json()).preset).toBeNull();
  });

  it("deletes a preset; its link then opens the plain form", async () => {
    const s = await formScene();
    const preset = (await (
      await s.createPreset({ name: "Dock 2", values: {} })
    ).json()) as { id: string };
    const removed = await s.as(s.admin)(
      `/intake-form/project/${s.project.id}/presets/${preset.id}`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(200);
    const form = await s.publicCall(`/${s.token}?preset=${preset.id}`);
    expect((await form.json()).preset).toBeNull();
  });
});

describe("photos on the public form", () => {
  it("attaches photos to the new request only, typed by content", async () => {
    const s = await formScene("optional");
    const sent = await s.submitWithFiles({ title: "Oil leak" }, [
      new File([JPEG], "leak.html", { type: "text/html" }),
    ]);
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await sent.json()).filesSaved).toBe(1);

    const item = await itemByTitle(s.project.id, "Oil leak");
    const assets = await db
      .select()
      .from(schema.assetTable)
      .where(eq(schema.assetTable.taskId, item?.taskId ?? ""));
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      mimeType: "image/jpeg",
      filename: "leak.jpg",
      surface: "attachment",
      createdBy: null,
    });
  });

  it("refuses files that aren't photos or PDFs, and files when photos are off", async () => {
    const s = await formScene("optional");
    const svg = new File(["<svg onload='x'/>"], "a.png", { type: "image/png" });
    expect((await s.submitWithFiles({ title: "A" }, [svg])).status).toBe(400);

    const off = await formScene("off");
    expect(
      (
        await off.submitWithFiles({ title: "B" }, [
          new File([JPEG], "b.jpg", { type: "image/jpeg" }),
        ])
      ).status,
    ).toBe(400);
    expect(await itemByTitle(s.project.id, "A")).toBeNull();
  });

  it("refuses too many files and requires a photo when the admin says so", async () => {
    const s = await formScene("required");
    const six = Array.from(
      { length: 6 },
      (_, i) => new File([JPEG], `${i}.jpg`, { type: "image/jpeg" }),
    );
    expect((await s.submitWithFiles({ title: "Six" }, six)).status).toBe(400);
    const noPhoto = await s.submit({ title: "No photo" });
    expect(noPhoto.status).toBe(400);
    expect(await noPhoto.text()).toContain("Add a photo");
  });

  it("limits sends with files per IP address", async () => {
    const s = await formScene("optional");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await s.submitWithFiles({ title: `Leak ${i}` }, [
        new File([JPEG], "x.jpg", { type: "image/jpeg" }),
      ]);
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });

  it("answers 400 when the server has no file storage", async () => {
    const s = await formScene("optional");
    vi.stubEnv("MARGAYA_LOCAL_STORAGE", "false");
    const form = await s.publicCall(`/${s.token}`);
    expect((await form.json()).photos.mode).toBe("off");
    expect(
      (
        await s.submitWithFiles({ title: "C" }, [
          new File([JPEG], "c.jpg", { type: "image/jpeg" }),
        ])
      ).status,
    ).toBe(400);
  });
});

describe("the reporter's status link and emails", () => {
  it("shows only the status and the public note", async () => {
    const s = await formScene();
    const sent = await s.submit({
      title: "Secret title",
      description: "Private detail",
      email: "rae@example.test",
    });
    const { statusPath } = (await sent.json()) as { statusPath: string };
    expect(statusPath).toMatch(/^\/request-status\/[A-Za-z0-9]{22}$/);
    const token = statusPath.split("/").pop() ?? "";

    const first = await s.publicCall(`/status/${token}`);
    expect(first.status).toBe(200);
    const body = (await first.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "note",
      "state",
      "submittedAt",
      "updatedAt",
    ]);
    expect(body.state).toBe("received");
    const raw = JSON.stringify(body);
    for (const secret of [
      "Secret title",
      "Private detail",
      "rae@example.test",
      s.project.id,
      s.workspace.id,
    ]) {
      expect(raw).not.toContain(secret);
    }

    expect((await s.publicCall("/status/notarealtoken12345678")).status).toBe(
      404,
    );
  });

  it("lets triagers set the public note, not viewers", async () => {
    const s = await formScene();
    const sent = await s.submit({ title: "Wet floor" });
    const token = ((await sent.json()).statusPath as string).split("/").pop();
    const item = await itemByTitle(s.project.id, "Wet floor");
    const path = `/intake/item/${item?.id}/reporter-note`;

    expect(
      (await s.as(s.viewer)(path, json("PUT", { note: "x" }))).status,
    ).toBe(403);
    const saved = await s.as(s.member)(
      path,
      json("PUT", { note: "Cleaned up, thanks" }),
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await saved.json()).reporter).toEqual({
      updates: false,
      note: "Cleaned up, thanks",
    });
    const status = await s.publicCall(`/status/${token}`);
    expect((await status.json()).note).toBe("Cleaned up, thanks");

    // In-app requests have no status link.
    const inApp = await s
      .submit({ title: "x" })
      .then(() =>
        s.as(s.member)(
          `/intake/project/${s.project.id}`,
          json("POST", { title: "In app" }),
        ),
      );
    const inAppItem = (await inApp.json()) as { id: string; reporter: unknown };
    expect(inAppItem.reporter).toBeNull();
    expect(
      (
        await s.as(s.member)(
          `/intake/item/${inAppItem.id}/reporter-note`,
          json("PUT", { note: "x" }),
        )
      ).status,
    ).toBe(400);
  });

  it("emails the reporter once per change when they asked for it", async () => {
    setSmtpConfiguredForTests(true);
    const s = await formScene();
    const sent = await s.submit({
      title: "Broken light",
      email: "rae@example.test",
      wantsUpdates: true,
      locale: "de-DE",
    });
    expect(sent.status, await sent.clone().text()).toBe(200);
    const item = await itemByTitle(s.project.id, "Broken light");
    if (!item) throw new Error("item");
    expect((await intakeRow(item.id))?.reporterEmail).toBe("rae@example.test");

    await s.action(s.member, item.id, "accept", { status: "to-do" });
    await vi.waitFor(() => expect(sentIntakeReporterEmails).toHaveLength(1), {
      timeout: 5_000,
    });
    expect(sentIntakeReporterEmails[0]).toMatchObject({
      to: "rae@example.test",
      data: { state: "accepted", locale: "de-DE" },
    });

    const moved = await s.as(s.member)(
      `/task/status/${item.taskId}`,
      json("PUT", { status: "done" }),
    );
    expect(moved.status, await moved.clone().text()).toBe(200);
    await vi.waitFor(() => expect(sentIntakeReporterEmails).toHaveLength(2), {
      timeout: 5_000,
    });
    expect(sentIntakeReporterEmails[1]?.data.state).toBe("done");
    expect(String(sentIntakeReporterEmails[1]?.data.statusUrl)).toMatch(
      /\/request-status\/[A-Za-z0-9]{22}$/,
    );

    // Back to in progress and done again: nothing new to say.
    await s.as(s.member)(
      `/task/status/${item.taskId}`,
      json("PUT", { status: "in-progress" }),
    );
    await s.as(s.member)(
      `/task/status/${item.taskId}`,
      json("PUT", { status: "done" }),
    );
    await settle(300);
    expect(sentIntakeReporterEmails).toHaveLength(2);
  });

  it("keeps the team's note out of emails; the status link shows it", async () => {
    setSmtpConfiguredForTests(true);
    const s = await formScene();
    const sent = await s.submit({
      title: "Leaking valve",
      email: "rae@example.test",
      wantsUpdates: true,
    });
    const token = ((await sent.json()).statusPath as string).split("/").pop();
    const item = await itemByTitle(s.project.id, "Leaking valve");
    if (!item) throw new Error("item");
    await s.action(s.member, item.id, "decline", {
      note: "Already fixed on the night shift",
    });
    await vi.waitFor(() => expect(sentIntakeReporterEmails).toHaveLength(1), {
      timeout: 5_000,
    });
    expect(sentIntakeReporterEmails[0]?.data).toMatchObject({
      state: "declined",
      note: null,
    });
    expect(JSON.stringify(sentIntakeReporterEmails[0])).not.toContain(
      "night shift",
    );
    const status = await s.publicCall(`/status/${token}`);
    expect((await status.json()).note).toBe("Already fixed on the night shift");
  });

  it("limits status-email sign-ups per address a day", async () => {
    const s = await formScene();
    await s.as(s.admin)(
      `/intake-form/project/${s.project.id}`,
      json("PUT", { emailField: "off" }),
    );
    // Earlier sign-ups for this address today, from anywhere.
    for (let i = 1; i < UPDATES_PER_ADDRESS_PER_DAY; i += 1) {
      await updatesPerAddress.consume(updatesAddressKey("pat@example.test"));
    }
    const ask = (title: string, address: string) =>
      s.submit({ title, wantsUpdates: true, updatesEmail: address });
    expect((await ask("Last one today", "Pat@Example.test")).status).toBe(200);
    const refused = await ask("One too many", "pat@example.test");
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("try again tomorrow");
    expect(await itemByTitle(s.project.id, "One too many")).toBeNull();
    // Without updates, or for another address, it still goes through.
    expect((await s.submit({ title: "No updates" })).status).toBe(200);
    expect((await ask("Someone else", "kim@example.test")).status).toBe(200);

    // The form's own email field counts the same way.
    await s.as(s.admin)(
      `/intake-form/project/${s.project.id}`,
      json("PUT", { emailField: "optional" }),
    );
    const viaField = await s.submit({
      title: "Through the field",
      email: "pat@example.test",
      wantsUpdates: true,
    });
    expect(viaField.status).toBe(400);
  });

  it("sends nothing without the reporter's consent or without SMTP", async () => {
    const s = await formScene();
    await s.submit({ title: "No consent", email: "a@example.test" });
    await s.submit({
      title: "No SMTP",
      email: "b@example.test",
      wantsUpdates: true,
    });
    for (const title of ["No consent", "No SMTP"]) {
      const item = await itemByTitle(s.project.id, title);
      await s.action(s.member, item?.id ?? "", "decline", { note: "No" });
    }
    await settle(300);
    expect(sentIntakeReporterEmails).toHaveLength(0);
    const form = await s.publicCall(`/${s.token}`);
    expect((await form.json()).reporterUpdates).toBe(false);
  });

  it("asks for an address when the form has no email field", async () => {
    const s = await formScene();
    await s.as(s.admin)(
      `/intake-form/project/${s.project.id}`,
      json("PUT", { emailField: "off" }),
    );
    expect(
      (await s.submit({ title: "No address", wantsUpdates: true })).status,
    ).toBe(400);
    const ok = await s.submit({
      title: "Own address",
      wantsUpdates: true,
      updatesEmail: "Rae@Example.test",
    });
    expect(ok.status).toBe(200);
    const item = await itemByTitle(s.project.id, "Own address");
    const row = await intakeRow(item?.id ?? "");
    expect(row?.reporterEmail).toBe("rae@example.test");
    // The admin chose not to collect emails: triagers don't see this one.
    expect(row?.submitterEmail).toBeNull();
  });
});
