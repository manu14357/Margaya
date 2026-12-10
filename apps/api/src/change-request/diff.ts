import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  inspectionChecklistTable,
  itemFileMetaTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
  processTable,
  recordAttachmentTable,
  unitTable,
  workCenterTable,
} from "../database/schema";
import { canReadFile } from "../record-file/service";
import { type AffectedItem, affectedItemsOf } from "./queries";

// What a change request changes, item by item: the draft method against
// its base (BOM lines and operations), the new item's attributes and
// properties against the item it follows, and record files. Rows are
// matched by a stable key: lines by component item and occurrence,
// operations by name and occurrence, so a reordered list never reads as
// removals plus additions. The order of operations is the routing, so an
// operation that moved shows its position. Never costs or prices.
// Record files list only those the caller may open (their read roles).

/**
 * Whose diff it is, or "all" for the server's own checks: the caller's
 * workspace role (files whose read roles leave it out are skipped) and the
 * projects hidden from them (an inspection checklist there stays unnamed).
 */
export type DiffAccess =
  | { role: string | null; hiddenProjectIds: ReadonlySet<string> }
  | "all";

export type FieldChange = {
  field: string;
  from: string | null;
  to: string | null;
};
export type DiffFile = { id: string; mimeType: string; size: number };
export type RowChange = {
  kind: "added" | "removed" | "changed";
  key: string;
  label: string;
  fields: FieldChange[];
  /** Files only: the old and the new file, to open them. */
  file?: { from: DiffFile | null; to: DiffFile | null };
};

type Comparable = {
  key: string;
  label: string;
  values: Record<string, string | null>;
  file?: DiffFile;
};

/** Occurrence keys: the second line of the same component is "id#2". */
export function withOccurrence<T>(
  rows: readonly T[],
  baseKey: (row: T) => string,
): { key: string; row: T }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = baseKey(row);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, row };
  });
}

/** Pure: added, removed and changed rows between two keyed lists. */
export function diffRows(
  before: readonly Comparable[],
  after: readonly Comparable[],
): RowChange[] {
  const old = new Map(before.map((row) => [row.key, row]));
  const next = new Map(after.map((row) => [row.key, row]));
  const out: RowChange[] = [];
  const files = (from?: Comparable, to?: Comparable) =>
    from?.file || to?.file
      ? { file: { from: from?.file ?? null, to: to?.file ?? null } }
      : {};
  for (const row of after) {
    const prior = old.get(row.key);
    if (!prior) {
      out.push({
        kind: "added",
        key: row.key,
        label: row.label,
        ...files(undefined, row),
        fields: Object.entries(row.values)
          .filter(([, value]) => value !== null && value !== "")
          .map(([field, value]) => ({ field, from: null, to: value })),
      });
      continue;
    }
    const fields = diffValues(prior.values, row.values);
    if (fields.length > 0) {
      out.push({
        kind: "changed",
        key: row.key,
        label: row.label,
        ...files(prior, row),
        fields,
      });
    }
  }
  for (const row of before) {
    if (next.has(row.key)) continue;
    out.push({
      kind: "removed",
      key: row.key,
      label: row.label,
      ...files(row, undefined),
      fields: Object.entries(row.values)
        .filter(([, value]) => value !== null && value !== "")
        .map(([field, value]) => ({ field, from: value, to: null })),
    });
  }
  return out;
}

/** Pure: the fields whose values differ, in the order of `after`. */
export function diffValues(
  before: Record<string, string | null>,
  after: Record<string, string | null>,
): FieldChange[] {
  const fields = new Set([...Object.keys(after), ...Object.keys(before)]);
  const out: FieldChange[] = [];
  for (const field of fields) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if ((from ?? "") !== (to ?? "")) out.push({ field, from, to });
  }
  return out;
}

/**
 * Pure: the rows that changed places among the rows both lists have (the
 * fewest moves that explain the new order). Added and removed rows shift
 * nothing: inserting one at the top is not a move of all the others.
 */
export function movedKeys(
  before: readonly string[],
  after: readonly string[],
): Set<string> {
  const rank = new Map(before.map((key, index) => [key, index]));
  const common = after.filter((key) => rank.has(key));
  const ranks = common.map((key) => rank.get(key) ?? 0);
  // Longest run that kept its order; everything outside it moved.
  const length: number[] = [];
  const previous: number[] = [];
  let last = -1;
  for (let i = 0; i < ranks.length; i++) {
    length[i] = 1;
    previous[i] = -1;
    for (let j = 0; j < i; j++) {
      if (
        (ranks[j] ?? 0) < (ranks[i] ?? 0) &&
        (length[j] ?? 0) + 1 > (length[i] ?? 0)
      ) {
        length[i] = (length[j] ?? 0) + 1;
        previous[i] = j;
      }
    }
    if (last < 0 || (length[i] ?? 0) > (length[last] ?? 0)) last = i;
  }
  const moved = new Set(common);
  for (let i = last; i >= 0; i = previous[i] ?? -1) {
    moved.delete(common[i] as string);
  }
  return moved;
}

/** Pure: `diffRows` for a routing, where the order itself is the change. */
export function diffSequence(
  before: readonly Comparable[],
  after: readonly Comparable[],
): RowChange[] {
  const moved = movedKeys(
    before.map((row) => row.key),
    after.map((row) => row.key),
  );
  const place = (rows: readonly Comparable[]) =>
    rows.map((row, index) =>
      moved.has(row.key)
        ? {
            ...row,
            // Numbered 10, 20, 30 as the routing shows them.
            values: { position: String((index + 1) * 10), ...row.values },
          }
        : row,
    );
  return diffRows(place(before), place(after));
}

/** Trims trailing zeros of decimals so 2.000 and 2 compare equal. */
export function decimal(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

const component = alias(itemTable, "cr_diff_component");

async function methodLines(methodId: string | null) {
  if (!methodId) return [];
  const rows = await db
    .select({
      componentItemId: itemMethodLineTable.componentItemId,
      number: component.number,
      revision: component.revision,
      name: component.name,
      quantity: itemMethodLineTable.quantity,
      unit: unitTable.code,
      conversionFactor: itemMethodLineTable.conversionFactor,
      scrapPercent: itemMethodLineTable.scrapPercent,
      lineType: itemMethodLineTable.lineType,
      operationName: itemMethodOperationTable.name,
      note: itemMethodLineTable.note,
    })
    .from(itemMethodLineTable)
    .innerJoin(component, eq(component.id, itemMethodLineTable.componentItemId))
    .leftJoin(unitTable, eq(unitTable.id, itemMethodLineTable.unitId))
    .leftJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, itemMethodLineTable.operationId),
    )
    .where(eq(itemMethodLineTable.methodId, methodId))
    .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
  return withOccurrence(rows, (row) => row.componentItemId).map(
    ({ key, row }) => ({
      key,
      // The revision tells two lines of one number apart.
      label: `${row.number}${row.revision ? ` ${row.revision}` : ""} ${row.name}`,
      values: {
        quantity: decimal(row.quantity),
        unit: row.unit ?? null,
        conversionFactor: decimal(row.conversionFactor),
        scrapPercent: decimal(row.scrapPercent),
        lineType: row.lineType,
        operation: row.operationName ?? null,
        note: row.note ?? null,
      },
    }),
  );
}

/**
 * Pure: one step with what it accepts, for example "Bore [10 - 10.2 mm] *".
 * A tolerance or a choice is what reviewers must see; * marks a required
 * answer, as the step editor does.
 */
export function stepText(step: {
  label: string;
  required: boolean;
  min: string | null;
  max: string | null;
  unit: string | null;
  options: readonly string[] | null;
}): string {
  const min = decimal(step.min);
  const max = decimal(step.max);
  const range =
    min !== null && max !== null
      ? `${min} - ${max}`
      : min !== null
        ? `>= ${min}`
        : max !== null
          ? `<= ${max}`
          : "";
  const accepts = [
    [range, step.unit ?? ""].filter(Boolean).join(" "),
    (step.options ?? []).join(" / "),
  ]
    .filter(Boolean)
    .join(", ");
  return `${step.label}${accepts ? ` [${accepts}]` : ""}${step.required ? " *" : ""}`;
}

async function methodOperations(methodId: string | null, access: DiffAccess) {
  if (!methodId) return [];
  const operations = await db
    .select({
      id: itemMethodOperationTable.id,
      position: itemMethodOperationTable.position,
      name: itemMethodOperationTable.name,
      type: itemMethodOperationTable.type,
      process: processTable.name,
      workCenter: workCenterTable.name,
      workCenterText: itemMethodOperationTable.workCenterText,
      setupMinutes: itemMethodOperationTable.setupMinutes,
      runMinutes: itemMethodOperationTable.runMinutes,
      parallel: itemMethodOperationTable.parallel,
      instruction: itemMethodOperationTable.instruction,
      checklistId: inspectionChecklistTable.id,
      checklist: inspectionChecklistTable.name,
      checklistProjectId: inspectionChecklistTable.projectId,
    })
    .from(itemMethodOperationTable)
    .leftJoin(
      processTable,
      eq(processTable.id, itemMethodOperationTable.processId),
    )
    .leftJoin(
      inspectionChecklistTable,
      eq(
        inspectionChecklistTable.id,
        itemMethodOperationTable.inspectionChecklistId,
      ),
    )
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, itemMethodOperationTable.workCenterId),
    )
    .where(eq(itemMethodOperationTable.methodId, methodId))
    .orderBy(
      asc(itemMethodOperationTable.position),
      asc(itemMethodOperationTable.id),
    );
  const ids = operations.map((row) => row.id);
  const tool = alias(itemTable, "cr_diff_tool");
  const [steps, tools, parameters] = ids.length
    ? await Promise.all([
        db
          .select({
            operationId: itemOperationStepTable.operationId,
            label: itemOperationStepTable.label,
            kind: itemOperationStepTable.kind,
            help: itemOperationStepTable.help,
            required: itemOperationStepTable.required,
            min: itemOperationStepTable.min,
            max: itemOperationStepTable.max,
            unit: itemOperationStepTable.unit,
            options: itemOperationStepTable.options,
          })
          .from(itemOperationStepTable)
          .where(inArray(itemOperationStepTable.operationId, ids))
          .orderBy(asc(itemOperationStepTable.position)),
        db
          .select({
            operationId: itemOperationToolTable.operationId,
            number: tool.number,
            quantity: itemOperationToolTable.quantity,
            note: itemOperationToolTable.note,
          })
          .from(itemOperationToolTable)
          .innerJoin(tool, eq(tool.id, itemOperationToolTable.toolItemId))
          .where(inArray(itemOperationToolTable.operationId, ids))
          .orderBy(asc(itemOperationToolTable.position)),
        db
          .select({
            operationId: itemOperationParameterTable.operationId,
            key: itemOperationParameterTable.key,
            value: itemOperationParameterTable.value,
            unit: itemOperationParameterTable.unit,
          })
          .from(itemOperationParameterTable)
          .where(inArray(itemOperationParameterTable.operationId, ids))
          .orderBy(asc(itemOperationParameterTable.position)),
      ])
    : [[], [], []];
  const joined = <T extends { operationId: string }>(
    rows: readonly T[],
    id: string,
    text: (row: T) => string,
  ) => {
    const list = rows.filter((row) => row.operationId === id).map(text);
    return list.length ? list.join("; ") : null;
  };
  return withOccurrence(operations, (row) => row.name.trim().toLowerCase()).map(
    ({ key, row }) => ({
      key,
      label: row.name,
      values: {
        type: row.type,
        process: row.process ?? null,
        workCenter: row.workCenter ?? row.workCenterText ?? null,
        setupMinutes: decimal(row.setupMinutes),
        runMinutes: decimal(row.runMinutes),
        parallel: row.parallel ? "true" : "false",
        instruction: row.instruction ?? null,
        checklist:
          access !== "all" &&
          row.checklistProjectId &&
          access.hiddenProjectIds.has(row.checklistProjectId)
            ? row.checklistId
            : (row.checklist ?? null),
        steps: joined(steps, row.id, stepText),
        // Codes, translated where they are shown.
        stepTypes: joined(steps, row.id, (step) => step.kind),
        stepHelp: joined(
          steps.filter((step) => step.help),
          row.id,
          (step) => `${step.label}: ${step.help}`,
        ),
        tools: joined(
          tools,
          row.id,
          (entry) =>
            `${entry.number} × ${decimal(entry.quantity)}${entry.note ? ` (${entry.note})` : ""}`,
        ),
        parameters: joined(
          parameters,
          row.id,
          (entry) =>
            `${entry.key}=${entry.value ?? ""}${entry.unit ? ` ${entry.unit}` : ""}`,
        ),
      },
    }),
  );
}

async function itemValues(itemId: string | null) {
  if (!itemId) return null;
  const [row] = await db
    .select({
      name: itemTable.name,
      description: itemTable.description,
      kind: itemTable.kind,
      supply: itemTable.supply,
      tracking: itemTable.tracking,
      unit: unitTable.code,
      properties: itemTable.properties,
    })
    .from(itemTable)
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(eq(itemTable.id, itemId))
    .limit(1);
  if (!row) return null;
  const values: Record<string, string | null> = {
    name: row.name,
    description: row.description ?? null,
    kind: row.kind,
    supply: row.supply,
    tracking: row.tracking,
    unit: row.unit ?? null,
  };
  const properties = (row.properties ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(properties)) {
    values[`property:${key}`] = value === null ? null : String(value);
  }
  return values;
}

/** Record files of an item the caller may open. */
async function itemFiles(itemId: string | null, access: DiffAccess) {
  if (!itemId) return { available: true, rows: [] as Comparable[] };
  try {
    const rows = await db
      .select({
        id: recordAttachmentTable.id,
        fileName: recordAttachmentTable.fileName,
        mimeType: recordAttachmentTable.mimeType,
        size: recordAttachmentTable.size,
        role: itemFileMetaTable.role,
        revisionLabel: itemFileMetaTable.revisionLabel,
        readRoles: itemFileMetaTable.readRoles,
        writeRoles: itemFileMetaTable.writeRoles,
      })
      .from(recordAttachmentTable)
      .leftJoin(
        itemFileMetaTable,
        eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
      )
      .where(
        and(
          eq(recordAttachmentTable.recordType, "item"),
          eq(recordAttachmentTable.recordId, itemId),
          // Its picture is not one of the documents reviewers compare.
          ne(recordAttachmentTable.kind, "thumbnail"),
        ),
      )
      .orderBy(
        asc(recordAttachmentTable.fileName),
        asc(recordAttachmentTable.createdAt),
      );
    const list =
      access === "all"
        ? rows
        : rows.filter((row) => canReadFile(row, access.role));
    return {
      available: true,
      rows: withOccurrence(list, (row) => row.fileName.toLowerCase()).map(
        ({ key, row }) => ({
          key,
          label: row.fileName,
          file: { id: row.id, mimeType: row.mimeType, size: row.size },
          values: {
            size: String(row.size),
            kind: row.role ?? null,
            revisionLabel: row.revisionLabel ?? null,
          },
        }),
      ),
    };
  } catch {
    return { available: false, rows: [] as Comparable[] };
  }
}

export async function itemDiff(item: AffectedItem, access: DiffAccess) {
  const [beforeLines, afterLines, beforeOps, afterOps] = await Promise.all([
    methodLines(item.baseMethod?.id ?? null),
    methodLines(item.draftMethod?.id ?? null),
    methodOperations(item.baseMethod?.id ?? null, access),
    methodOperations(item.draftMethod?.id ?? null, access),
  ]);
  // Attributes and files compare the item the change follows with the one
  // it makes; a version change keeps the item, so only its method differs.
  const fromItemId = item.item?.id ?? null;
  const toItemId = item.newItem?.id ?? null;
  const [beforeItem, afterItem, beforeFiles, afterFiles] = toItemId
    ? await Promise.all([
        itemValues(fromItemId),
        itemValues(toItemId),
        itemFiles(fromItemId, access),
        itemFiles(toItemId, access),
      ])
    : [
        null,
        null,
        { available: true, rows: [] },
        { available: true, rows: [] },
      ];
  const properties = afterItem ? diffValues(beforeItem ?? {}, afterItem) : [];
  const bomLines = diffRows(beforeLines, afterLines);
  const operations = diffSequence(beforeOps, afterOps);
  const files = diffRows(beforeFiles.rows, afterFiles.rows);
  return {
    changeItemId: item.id,
    changeType: item.changeType,
    item: item.item,
    newItem: item.newItem,
    baseVersion: item.baseMethod?.version ?? null,
    draftVersion: item.draftMethod?.version ?? null,
    properties,
    bomLines,
    operations,
    files,
    filesAvailable: beforeFiles.available && afterFiles.available,
    unchanged:
      properties.length === 0 &&
      bomLines.length === 0 &&
      operations.length === 0 &&
      files.length === 0,
  };
}

export type ItemDiff = Awaited<ReturnType<typeof itemDiff>>;

export async function changeRequestDiff(
  changeRequestId: string,
  access: DiffAccess,
) {
  const items = await affectedItemsOf([changeRequestId]);
  return {
    changeRequestId,
    items: await Promise.all(items.map((item) => itemDiff(item, access))),
  };
}
