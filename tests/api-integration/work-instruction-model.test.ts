import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { storeRecordFile } from "../../apps/api/src/record-file/service";
import { stepFileInWork } from "../../apps/api/src/work-instruction/lifecycle";
import { resetTestDatabase } from "./helpers/database";
import { instructionScene, PNG } from "./helpers/work-instructions";

// A step's 3D view: the model and its picture are files of the instruction,
// kept through publishing and duplicating, and the item's model comes in as
// a copy.

let storageDir: string;

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-step-models-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase();
});

const view = (fileId: string, stillFileId: string | null = null) => ({
  fileId,
  stillFileId,
  shown: ["root/bracket", "root/bracket"],
  ghosted: ["root/plate", "root/bolt"],
  hidden: ["root/bolt"],
  camera: { position: [100, 80, 60], target: [0, 0, 0] },
  move: { partIds: ["root/bracket"], direction: [0, 0, 3], distanceMm: 40 },
});

describe("a step's 3D view", () => {
  it("is saved, kept through publishing and copied with a duplicate", async () => {
    const s = await instructionScene();
    const made = await s.instruction([{ title: "Fit" }], { publish: false });
    const model = await s.file(
      "work_instruction",
      made.id,
      "bracket.glb",
      "model/gltf-binary",
    );
    const still = await s.file("work_instruction", made.id, "view.png");
    const stepPath = `${made.version}/steps/${made.steps[0].id}`;
    const saved = await s.ok(s.owner, "PATCH", stepPath, {
      model: view(model, still),
    });
    expect(saved.steps[0].model).toMatchObject({
      file: { id: model, fileName: "bracket.glb" },
      still: { id: still },
      shown: ["root/bracket"],
      // Hidden wins over see-through.
      ghosted: ["root/plate"],
      hidden: ["root/bolt"],
      camera: { position: [100, 80, 60], target: [0, 0, 0] },
      move: { partIds: ["root/bracket"], direction: [0, 0, 1], distanceMm: 40 },
    });
    // Other fields leave the view alone.
    const renamed = await s.ok(s.owner, "PATCH", stepPath, { title: "Fit it" });
    expect(renamed.steps[0].model.file.id).toBe(model);

    await s.ok(s.owner, "POST", `${made.version}/publish`, {});
    // Publishing drops files no step shows, but not the model or its picture.
    const files = await s.ok(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/work_instruction/${made.id}/files`,
    );
    expect(files.files.map((file: { id: string }) => file.id).sort()).toEqual(
      [model, still].sort(),
    );
    const read = await s.ok(s.viewer, "GET", made.version);
    expect(read.steps[0].model.file.id).toBe(model);
    // Devices on the floor open the files of a published step.
    expect(await stepFileInWork(made.id, model)).toBe(true);
    expect(await stepFileInWork(made.id, still)).toBe(true);
    // The files can't be deleted while a step shows them.
    const deleted = await s.request(
      s.owner,
      "DELETE",
      `/workspace/${s.workspaceId}/records/work_instruction/${made.id}/files/${model}`,
    );
    expect(deleted.status).toBe(409);

    const copy = await s.ok(s.owner, "POST", `${made.path}/duplicate`, {
      name: "Copy",
    });
    const copied = await s.ok(
      s.owner,
      "GET",
      `${s.base}/instructions/${copy.id}/versions/${copy.draft.id}`,
    );
    const own = copied.steps[0].model;
    expect(own.file.id).not.toBe(model);
    expect(own.file.recordId).toBe(copy.id);
    expect(own.still.recordId).toBe(copy.id);

    // A new version starts with the same view, and removing it is a change.
    const next = await s.ok(s.owner, "POST", `${made.path}/versions`, {});
    const draftPath = `${made.path}/versions/${next.id}`;
    const draft = await s.ok(s.owner, "GET", draftPath);
    expect(draft.steps[0].model.file.id).toBe(model);
    await s.ok(s.owner, "PATCH", `${draftPath}/steps/${draft.steps[0].id}`, {
      model: null,
    });
    const compared = await s.ok(
      s.owner,
      "GET",
      `${made.path}/compare?from=${made.versionId}&to=${next.id}`,
    );
    expect(compared.changes[0].fields).toEqual(["model"]);
  });

  it("refuses files of others, pictures that aren't and moves without a direction", async () => {
    const s = await instructionScene();
    const made = await s.instruction([{ title: "Fit" }], { publish: false });
    const other = await s.instruction([], { publish: false });
    const model = await s.file(
      "work_instruction",
      made.id,
      "bracket.glb",
      "model/gltf-binary",
    );
    const foreign = await s.file(
      "work_instruction",
      other.id,
      "other.glb",
      "model/gltf-binary",
    );
    const stepPath = `${made.version}/steps/${made.steps[0].id}`;
    const tries = [
      view(foreign),
      view(model, model),
      {
        ...view(model),
        move: { partIds: ["a"], direction: [0, 0, 0], distanceMm: 10 },
      },
      {
        ...view(model),
        move: { partIds: [], direction: [0, 0, 1], distanceMm: 10 },
      },
      { ...view(model), camera: { position: [0, 0], target: [0, 0, 0] } },
    ];
    for (const model of tries) {
      const res = await s.request(s.owner, "PATCH", stepPath, { model });
      expect(res.status, JSON.stringify(model)).toBe(400);
    }
    const member = await s.request(s.member, "PATCH", stepPath, {
      model: view(model),
    });
    expect(member.status).toBe(403);
    // A view with only a model is fine: the whole model, as it is.
    const plain = await s.ok(s.owner, "PATCH", stepPath, {
      model: { fileId: model },
    });
    expect(plain.steps[0].model).toMatchObject({
      still: null,
      shown: [],
      ghosted: [],
      hidden: [],
      camera: null,
      move: null,
    });
  });
});

describe("the item's model", () => {
  it("comes in as one copy, only from the instruction's item", async () => {
    const s = await instructionScene();
    const made = await s.ok(s.owner, "POST", `${s.base}/instructions`, {
      name: "Fit",
      itemId: s.itemId,
    });
    const store = (recordType: string, recordId: string, fileName: string) =>
      storeRecordFile({
        workspaceId: s.workspaceId,
        recordType,
        recordId,
        fileName,
        mimeType: "model/gltf-binary",
        bytes: PNG,
        actorId: s.owner.id,
      }).then((file) => file.fileId);
    const itemModel = await store("item", s.itemId, "bracket.glb");
    const path = `${s.base}/instructions/${made.id}/item-model`;
    const copy = await s.ok(s.owner, "POST", path, { fileId: itemModel });
    expect(copy).toMatchObject({
      recordType: "work_instruction",
      recordId: made.id,
      fileName: "bracket.glb",
    });
    expect(copy.id).not.toBe(itemModel);
    const again = await s.ok(s.owner, "POST", path, { fileId: itemModel });
    expect(again.id).toBe(copy.id);

    // Usable in a step at once.
    const version = `${s.base}/instructions/${made.id}/versions/${made.draft.id}`;
    const step = await s.ok(s.owner, "POST", `${version}/steps`, {
      title: "Fit",
      model: { fileId: copy.id },
    });
    expect(step.steps[0].model.file.id).toBe(copy.id);

    // Not another record's file, not for a reader, not without an item.
    const elsewhere = await store("work_instruction", made.id, "own.glb");
    expect(
      (await s.request(s.owner, "POST", path, { fileId: elsewhere })).status,
    ).toBe(404);
    expect(
      (await s.request(s.viewer, "POST", path, { fileId: itemModel })).status,
    ).toBe(403);
    const loose = await s.instruction([], { publish: false });
    expect(
      (
        await s.request(s.owner, "POST", `${loose.path}/item-model`, {
          fileId: itemModel,
        })
      ).status,
    ).toBe(404);
  });
});
