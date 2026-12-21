import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ItemKind,
  type ItemSupply,
  itemFileMetaTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  recordAttachmentTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { createItem, type ItemRow, updateItem } from "../item/items";
import { ITEM_RECORD_TYPE } from "../item/types";
import { defaultMethodOf, quantityPer } from "../item-method/explode";
import { addLine, deleteLine, updateLine } from "../item-method/lines";
import { createMethod, deleteMethod } from "../item-method/methods";
import type { FileRole } from "../record-file/schema";
import { storeRecordFile, validateRecordUpload } from "../record-file/service";
import { ensureStandardUnits } from "../unit/service";
import { CONFIGURATOR_EVENTS } from "./types";

// One import for items, their BOMs and their files from another system.
// The other system's key is the item's external reference, so sending the
// same file again changes nothing: an item with the key is updated only
// where a field differs, a BOM becomes a new draft method only when its
// lines differ from the item's current method and from the last draft an
// import made, and a file is added only when the item has no file of that
// name and size. Such a draft is a copy of the current method with other
// parts, so activating it keeps the operations. Each part goes through
// the normal writes (item, method line, record file), so their checks and
// history apply. Rows answer one by one; one refusal never stops the rest.

export type ImportItem = {
  key: string;
  number?: string | null;
  name: string;
  kind?: ItemKind;
  unit?: string | null;
  supply?: ItemSupply;
  description?: string | null;
  externalUrl?: string | null;
};
export type ImportBomLine = {
  parentKey: string;
  componentKey: string;
  quantity: string;
  lineType?: "sub_assembly" | "kit" | "bought" | "stock" | null;
};
export type ImportFile = {
  itemKey: string;
  fileName: string;
  mimeType: string;
  contentBase64: string;
  role?: FileRole;
  revisionLabel?: string | null;
};

export type ImportOutcome = {
  section: "item" | "bom" | "file";
  key: string;
  action: "created" | "updated" | "unchanged" | "failed";
  message?: string;
};

const keyOf = (key: string) => key.trim().toLowerCase();

function messageOf(error: unknown) {
  if (error instanceof HTTPException) return error.message;
  return "Refused";
}

/** Pure: whether a wanted BOM matches the lines a method has, by component. */
export function sameBom(
  wanted: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>,
) {
  if (wanted.size !== current.size) return false;
  for (const [itemId, quantity] of wanted) {
    const now = current.get(itemId);
    if (now === undefined || compareDecimal(now, quantity) !== 0) return false;
  }
  return true;
}

/** What marks a draft as made here, so the next import finds it. */
const IMPORT_NOTE = "Imported";

const methodLines = (methodId: string) =>
  db
    .select({
      id: itemMethodLineTable.id,
      componentItemId: itemMethodLineTable.componentItemId,
      quantity: itemMethodLineTable.quantity,
      conversionFactor: itemMethodLineTable.conversionFactor,
    })
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.methodId, methodId))
    .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));

/** What one piece needs of each component, over all its lines. */
async function bomOf(methodId: string) {
  const bom = new Map<string, string>();
  for (const row of await methodLines(methodId)) {
    bom.set(
      row.componentItemId,
      addDecimal(bom.get(row.componentItemId) ?? "0", quantityPer(row)),
    );
  }
  return bom;
}

/** The newest draft an import made that nobody activated yet. */
async function importedDraftOf(itemId: string) {
  const [draft] = await db
    .select({ id: itemMethodTable.id, version: itemMethodTable.version })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        eq(itemMethodTable.status, "draft"),
        eq(itemMethodTable.note, IMPORT_NOTE),
        isNull(itemMethodTable.changeId),
      ),
    )
    .orderBy(desc(itemMethodTable.version))
    .limit(1);
  return draft ?? null;
}

type WantedLine = {
  componentItemId: string;
  quantity: string;
  lineType: ImportBomLine["lineType"];
};

/**
 * Makes a draft's parts list the wanted one. A part that stays keeps its
 * line, with its operation, scrap and note; only its quantity changes.
 */
async function replaceLines(
  methodId: string,
  wanted: readonly WantedLine[],
  actorId: string,
) {
  const rows = await methodLines(methodId);
  const left = new Set(wanted.map((line) => line.componentItemId));
  for (const row of rows) {
    if (!left.has(row.componentItemId)) {
      await deleteLine({ lineId: row.id, actorId });
    }
  }
  const before = await bomOf(methodId);
  for (const line of wanted) {
    const [first, ...more] = rows.filter(
      (row) => row.componentItemId === line.componentItemId,
    );
    if (!first) {
      await addLine({ methodId, actorId, line });
      continue;
    }
    const now = before.get(line.componentItemId) ?? "0";
    const resized = compareDecimal(now, line.quantity) !== 0;
    if (!resized && !line.lineType) continue;
    if (resized) {
      for (const row of more) await deleteLine({ lineId: row.id, actorId });
    }
    await updateLine({
      lineId: first.id,
      actorId,
      patch: {
        // The import counts in the part's own unit.
        ...(resized
          ? { quantity: line.quantity, unitId: null, conversionFactor: null }
          : {}),
        ...(line.lineType ? { lineType: line.lineType } : {}),
      },
    });
  }
}

export async function runImport(input: {
  workspaceId: string;
  userId: string;
  items: ImportItem[];
  bomLines: ImportBomLine[];
  files: ImportFile[];
}) {
  const { workspaceId, userId } = input;
  const outcomes: ImportOutcome[] = [];
  const keys = [
    ...new Set(
      [
        ...input.items.map((row) => row.key),
        ...input.bomLines.flatMap((row) => [row.parentKey, row.componentKey]),
        ...input.files.map((row) => row.itemKey),
      ].map(keyOf),
    ),
  ];
  if (
    new Set(input.items.map((row) => keyOf(row.key))).size !==
    input.items.length
  ) {
    throw new HTTPException(400, { message: "items: each key once" });
  }
  await ensureStandardUnits(workspaceId);
  const known = new Map<string, ItemRow>();
  const ambiguous = new Set<string>();
  if (keys.length) {
    const rows = await db
      .select()
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          eq(itemTable.isCurrentRevision, true),
          inArray(sql`lower(trim(${itemTable.externalRef}))`, keys),
        ),
      );
    for (const row of rows) {
      const key = keyOf(row.externalRef ?? "");
      if (known.has(key)) ambiguous.add(key);
      known.set(key, row);
    }
  }
  const units = new Map(
    (
      await db
        .select({ id: unitTable.id, code: unitTable.code })
        .from(unitTable)
        .where(eq(unitTable.workspaceId, workspaceId))
    ).map((unit) => [unit.code.toLowerCase(), unit.id]),
  );

  // Items first: BOM lines and files name them.
  let created = 0;
  let updated = 0;
  for (const row of input.items) {
    const key = keyOf(row.key);
    const fail = (message: string) =>
      outcomes.push({
        section: "item",
        key: row.key,
        action: "failed",
        message,
      });
    if (ambiguous.has(key)) {
      fail("Two items carry this key as their external reference");
      continue;
    }
    const unitId = row.unit
      ? units.get(row.unit.trim().toLowerCase())
      : undefined;
    if (row.unit && !unitId) {
      fail(`Unknown unit ${row.unit}`);
      continue;
    }
    try {
      const existing = known.get(key);
      if (!existing) {
        const item = await createItem({
          workspaceId,
          userId,
          number: row.number?.trim() || null,
          kind: row.kind ?? "part",
          name: row.name,
          description: row.description ?? null,
          unitId: unitId ?? null,
          supply: row.supply,
          externalRef: row.key.trim(),
          externalUrl: row.externalUrl ?? null,
        });
        known.set(key, item);
        created += 1;
        outcomes.push({ section: "item", key: row.key, action: "created" });
        continue;
      }
      const patch: Parameters<typeof updateItem>[0]["patch"] = {};
      if (row.name.trim() && row.name.trim() !== existing.name)
        patch.name = row.name;
      if (
        row.description !== undefined &&
        (row.description ?? null) !== existing.description
      ) {
        patch.description = row.description ?? null;
      }
      if (unitId && unitId !== existing.unitId) patch.unitId = unitId;
      if (row.supply && row.supply !== existing.supply)
        patch.supply = row.supply;
      if (
        row.externalUrl !== undefined &&
        (row.externalUrl ?? null) !== existing.externalUrl
      ) {
        patch.externalUrl = row.externalUrl ?? null;
      }
      if (Object.keys(patch).length === 0) {
        outcomes.push({ section: "item", key: row.key, action: "unchanged" });
        continue;
      }
      const item = await updateItem({ item: existing, userId, patch });
      known.set(key, item);
      updated += 1;
      outcomes.push({ section: "item", key: row.key, action: "updated" });
    } catch (error) {
      fail(messageOf(error));
    }
  }

  // BOMs, per parent: the whole wanted list against the current method.
  const byParent = new Map<string, ImportBomLine[]>();
  for (const line of input.bomLines) {
    const key = keyOf(line.parentKey);
    byParent.set(key, [...(byParent.get(key) ?? []), line]);
  }
  let boms = 0;
  for (const [parentKey, lines] of byParent) {
    const label = lines[0]?.parentKey ?? parentKey;
    const fail = (message: string) =>
      outcomes.push({ section: "bom", key: label, action: "failed", message });
    const parent = known.get(parentKey);
    if (!parent || ambiguous.has(parentKey)) {
      fail("No item has this key");
      continue;
    }
    const missing = lines.find(
      (line) =>
        !known.get(keyOf(line.componentKey)) ||
        ambiguous.has(keyOf(line.componentKey)),
    );
    if (missing) {
      fail(`No item has the component key ${missing.componentKey}`);
      continue;
    }
    const wanted = new Map<string, string>();
    for (const line of lines) {
      const id = known.get(keyOf(line.componentKey))?.id ?? "";
      const quantity = String(line.quantity).trim();
      if (
        !/^\d+(\.\d+)?$/.test(quantity) ||
        compareDecimal(quantity, "0") <= 0
      ) {
        fail(`Quantity of ${line.componentKey}: a number above zero`);
        wanted.clear();
        break;
      }
      wanted.set(
        id,
        addDecimal(wanted.get(id) ?? "0", roundDecimal(quantity, 6)),
      );
    }
    if (wanted.size === 0) continue;
    const method = await defaultMethodOf(parent.id);
    if (method && sameBom(wanted, await bomOf(method.id))) {
      outcomes.push({ section: "bom", key: label, action: "unchanged" });
      continue;
    }
    const waiting = await importedDraftOf(parent.id);
    if (waiting && sameBom(wanted, await bomOf(waiting.id))) {
      outcomes.push({
        section: "bom",
        key: label,
        action: "unchanged",
        message: `Draft version ${waiting.version}`,
      });
      continue;
    }
    let draftId: string | null = null;
    try {
      const draft = await createMethod({
        itemId: parent.id,
        actorId: userId,
        // With its operations; only the parts come from the file.
        fromMethodId: method?.id ?? null,
        note: IMPORT_NOTE,
      });
      draftId = draft.id;
      const types = new Map(
        lines.map((line) => [
          known.get(keyOf(line.componentKey))?.id ?? "",
          line.lineType ?? null,
        ]),
      );
      await replaceLines(
        draft.id,
        [...wanted].map(([componentItemId, quantity]) => ({
          componentItemId,
          quantity,
          lineType: types.get(componentItemId) ?? null,
        })),
        userId,
      );
      boms += 1;
      outcomes.push({
        section: "bom",
        key: label,
        action: method ? "updated" : "created",
        message: `Draft version ${draft.version}`,
      });
    } catch (error) {
      if (draftId) {
        await deleteMethod({ methodId: draftId, actorId: userId }).catch(
          () => undefined,
        );
      }
      fail(messageOf(error));
    }
  }

  // Files: added once per item, name and size.
  let files = 0;
  for (const file of input.files) {
    const label = `${file.itemKey}/${file.fileName}`;
    const fail = (message: string) =>
      outcomes.push({ section: "file", key: label, action: "failed", message });
    const item = known.get(keyOf(file.itemKey));
    if (!item || ambiguous.has(keyOf(file.itemKey))) {
      fail("No item has this key");
      continue;
    }
    try {
      const bytes = Buffer.from(file.contentBase64, "base64");
      if (bytes.byteLength === 0) {
        fail("The file is empty");
        continue;
      }
      const { name, type } = validateRecordUpload({
        fileName: file.fileName,
        contentType: file.mimeType,
        size: bytes.byteLength,
        kind: "file",
      });
      const [same] = await db
        .select({ id: recordAttachmentTable.id })
        .from(recordAttachmentTable)
        .where(
          and(
            eq(recordAttachmentTable.workspaceId, workspaceId),
            eq(recordAttachmentTable.recordType, ITEM_RECORD_TYPE),
            eq(recordAttachmentTable.recordId, item.id),
            eq(recordAttachmentTable.fileName, name),
            eq(recordAttachmentTable.size, bytes.byteLength),
          ),
        )
        .limit(1);
      if (same) {
        outcomes.push({ section: "file", key: label, action: "unchanged" });
        continue;
      }
      const stored = await storeRecordFile({
        workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: item.id,
        fileName: name,
        mimeType: type,
        bytes: new Uint8Array(bytes),
        actorId: userId,
      });
      if (file.role || file.revisionLabel) {
        await db
          .insert(itemFileMetaTable)
          .values({
            fileId: stored.fileId,
            workspaceId,
            role: file.role ?? "other",
            revisionLabel: file.revisionLabel?.trim().slice(0, 40) || null,
            updatedBy: userId,
          })
          .onConflictDoNothing();
      }
      files += 1;
      outcomes.push({ section: "file", key: label, action: "created" });
    } catch (error) {
      fail(
        error instanceof HTTPException
          ? error.message
          : "The file could not be stored. Check that uploads are set up.",
      );
    }
  }

  const summary = { created, updated, boms, files };
  if (created + updated + boms + files > 0) {
    await publishEvent(CONFIGURATOR_EVENTS.imported, {
      workspaceId,
      userId,
      ...summary,
    });
  }
  return {
    summary: {
      ...summary,
      unchanged: outcomes.filter((row) => row.action === "unchanged").length,
      failed: outcomes.filter((row) => row.action === "failed").length,
    },
    outcomes,
  };
}
