import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { requiredApprovalsFor } from "../approval-policy/service";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  columnTable,
  type Incoterm,
  projectTable,
  purchaseOrderTable,
  type SupplierStatus,
  supplierBillTable,
  supplierCarTable,
  supplierContactTable,
  supplierItemTable,
  supplierLocationTable,
  supplierQuoteTable,
  supplierReturnTable,
  supplierTable,
  taskTable,
  userTable,
  workOrderOutsideTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { withUnreadTasks } from "../project/visibility";
import {
  publishPurchasingChange,
  raiseSequencePastNumber,
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import { diffFields } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import { taskColumnJoin } from "../task/scope";
import { formatTaskKey } from "../task-activity/task-snapshot";
import {
  acknowledgementChanges,
  allowedActions,
  assertPreflight,
  defineStatusMachine,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import {
  bad,
  cleanCurrency,
  cleanEmail,
  cleanLine,
  cleanNotes,
  cleanWebsite,
  isForeignKeyViolation,
  isUniqueViolation,
  requiredLine,
} from "./clean";
import { loadSupplier, type SupplierRow } from "./lookup";
import { similarSuppliers } from "./names";
import { loadPurchasingSettings } from "./settings";
import { MAX_NOTES, MAX_SHORT_TEXT, MAX_SUPPLIER_NAME } from "./types";

// Suppliers: the master record, its list, and the rules a change runs.
//
// Status says whether the supplier is used: active, inactive (turned off),
// rejected, or pending while an approval is being decided. Approval is a
// fact beside it (approvedAt), and it goes away when what was approved is
// no longer true: the name or tax ID changes, the supplier is turned off,
// or an approver rejects it.

export const supplierMachine = defineStatusMachine({
  name: "supplier",
  states: ["pending", "active", "inactive", "rejected"] as SupplierStatus[],
  actions: {
    submit: { from: ["active"], to: "pending" },
    withdraw: { from: ["pending"], to: "active" },
    // Only someone who may approve brings a rejected supplier back.
    approve: {
      from: ["pending", "active", "rejected"],
      to: "active",
      permission: { supplier: ["approve"] },
    },
    reject: {
      from: ["pending", "active"],
      to: "rejected",
      permission: { supplier: ["approve"] },
    },
    deactivate: { from: ["active", "pending"], to: "inactive" },
    reactivate: { from: ["inactive"], to: "active" },
  },
});
export type SupplierAction = keyof typeof supplierMachine.actions;

/** Changing one of these on an approved supplier removes the approval. */
export const APPROVED_FIELDS = ["name", "taxId"] as const;

export type SupplierInput = {
  name: string;
  stage?: string | null;
  currency?: string;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  paymentTerms?: string | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  leadTimeDays?: number | null;
  accountNumber?: string | null;
  taxId?: string | null;
  notes?: string | null;
  externalRef?: string | null;
};

export type SupplierFields = Partial<
  Pick<
    SupplierRow,
    | "name"
    | "stage"
    | "currency"
    | "website"
    | "phone"
    | "email"
    | "paymentTerms"
    | "shippingMethod"
    | "incoterm"
    | "carrier"
    | "leadTimeDays"
    | "accountNumber"
    | "taxId"
    | "notes"
    | "externalRef"
  >
>;

/** The fields given, cleaned. The stage must be one of the workspace's. */
export function cleanSupplierFields(
  input: Partial<SupplierInput>,
  stages: readonly string[],
  currentStage: string | null = null,
): SupplierFields {
  const out: SupplierFields = {};
  if (input.name !== undefined) {
    out.name = requiredLine(input.name, "name", MAX_SUPPLIER_NAME);
  }
  if (input.stage !== undefined) {
    const stage = cleanLine(input.stage, "stage", MAX_SHORT_TEXT);
    const known = stage
      ? stages.find((name) => name.toLowerCase() === stage.toLowerCase())
      : null;
    if (stage && !known && stage !== currentStage) {
      bad(
        `stage: "${stage}" is not one of this workspace's supplier stages`,
        "one_of",
        { options: stages.join(", ") },
      );
    }
    out.stage = known ?? stage;
  }
  if (input.currency !== undefined) {
    out.currency = cleanCurrency(input.currency);
  }
  if (input.website !== undefined) {
    out.website = cleanWebsite(input.website, "website");
  }
  if (input.phone !== undefined)
    out.phone = cleanLine(input.phone, "phone", 60);
  if (input.email !== undefined) out.email = cleanEmail(input.email, "email");
  if (input.paymentTerms !== undefined) {
    out.paymentTerms = cleanLine(
      input.paymentTerms,
      "paymentTerms",
      MAX_SHORT_TEXT,
    );
  }
  if (input.shippingMethod !== undefined) {
    out.shippingMethod = cleanLine(
      input.shippingMethod,
      "shippingMethod",
      MAX_SHORT_TEXT,
    );
  }
  if (input.incoterm !== undefined) out.incoterm = input.incoterm;
  if (input.carrier !== undefined) {
    out.carrier = cleanLine(input.carrier, "carrier", MAX_SHORT_TEXT);
  }
  if (input.leadTimeDays !== undefined) out.leadTimeDays = input.leadTimeDays;
  if (input.accountNumber !== undefined) {
    out.accountNumber = cleanLine(input.accountNumber, "accountNumber", 100);
  }
  if (input.taxId !== undefined) {
    out.taxId = cleanLine(input.taxId, "taxId", 100);
  }
  if (input.notes !== undefined) {
    out.notes = cleanNotes(input.notes, "notes", MAX_NOTES);
  }
  if (input.externalRef !== undefined) {
    out.externalRef = cleanLine(
      input.externalRef,
      "externalRef",
      MAX_SHORT_TEXT,
    );
  }
  return out;
}

/** Names already used, and suppliers that look like the same company. */
export async function duplicateProblems(
  tx: Transaction,
  workspaceId: string,
  candidate: {
    id?: string;
    name: string;
    website?: string | null;
    email?: string | null;
    taxId?: string | null;
  },
): Promise<PostingProblem[]> {
  const existing = await tx
    .select({
      id: supplierTable.id,
      number: supplierTable.number,
      name: supplierTable.name,
      website: supplierTable.website,
      email: supplierTable.email,
      taxId: supplierTable.taxId,
    })
    .from(supplierTable)
    .where(eq(supplierTable.workspaceId, workspaceId));
  const taken = existing.find(
    (row) =>
      row.id !== candidate.id &&
      row.name.toLowerCase() === candidate.name.toLowerCase(),
  );
  if (taken) {
    return [
      {
        code: "supplier_name_taken",
        severity: "block",
        message: `${taken.number} already has the name ${taken.name}.`,
        values: { number: taken.number, name: taken.name },
        target: { type: SUPPLIER_RECORD_TYPE, id: taken.id },
      },
    ];
  }
  return similarSuppliers(candidate, existing)
    .slice(0, 5)
    .map((row) => ({
      code: "supplier_similar",
      severity: "warn" as const,
      message: `${row.number} ${row.name} looks like the same supplier.`,
      values: { number: row.number, name: row.name },
      target: { type: SUPPLIER_RECORD_TYPE, id: row.id },
    }));
}

const NAME_TAKEN = "Another supplier already uses this name or number";

function rethrowTaken(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new HTTPException(409, { message: NAME_TAKEN });
  }
  throw error;
}

/** Inserts a supplier inside `tx`; the caller ran the duplicate check. */
export async function insertSupplier(
  tx: Transaction,
  input: {
    workspaceId: string;
    userId: string;
    /** A typed number (imports); the next one otherwise. */
    number?: string | null;
    fields: SupplierFields & { name: string; currency: string };
    status?: "active" | "inactive";
    imported?: boolean;
  },
): Promise<SupplierRow> {
  const number =
    input.number ??
    (await takeNextNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: SUPPLIER_RECORD_TYPE,
    }));
  const [row] = await tx
    .insert(supplierTable)
    .values({
      ...input.fields,
      workspaceId: input.workspaceId,
      number,
      status: input.status ?? "active",
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .returning()
    .catch(rethrowTaken);
  if (!row) throw new Error("The supplier was not saved");
  if (input.number) {
    await raiseSequencePastNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: SUPPLIER_RECORD_TYPE,
      number: input.number,
    });
  }
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: row.id,
    action: "created",
    actorId: input.userId,
    changes: {
      number: row.number,
      name: row.name,
      ...(input.imported ? { imported: true } : {}),
    },
  });
  return row;
}

export async function announceSupplier(
  event: "supplier.created" | "supplier.updated" | "supplier.deleted",
  supplier: Pick<SupplierRow, "id" | "workspaceId" | "number">,
  userId: string | null,
  extra: Record<string, unknown> = {},
) {
  await publishEvent(event, {
    workspaceId: supplier.workspaceId,
    supplierId: supplier.id,
    number: supplier.number,
    userId,
    ...extra,
  });
  await publishPurchasingChange({
    workspaceId: supplier.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
  });
}

export async function createSupplier(input: {
  workspaceId: string;
  userId: string;
  fields: SupplierInput;
  acknowledgedWarnings?: string[];
}): Promise<SupplierRow> {
  const { workspaceId, userId } = input;
  const settings = await loadPurchasingSettings(db, workspaceId);
  const fields = cleanSupplierFields(input.fields, settings.supplierStages);
  const name = fields.name ?? bad("name: required");
  const currency =
    fields.currency ?? (await loadCompanyProfile(db, workspaceId)).currency;
  const row = await db.transaction(async (tx) => {
    const { acknowledged } = assertPreflight(
      await duplicateProblems(tx, workspaceId, { ...fields, name }),
      input.acknowledgedWarnings,
    );
    const created = await insertSupplier(tx, {
      workspaceId,
      userId,
      fields: { ...fields, name, currency },
    });
    if (acknowledged.length > 0) {
      await recordEvent(tx, {
        workspaceId,
        recordType: SUPPLIER_RECORD_TYPE,
        recordId: created.id,
        action: "warnings_acknowledged",
        actorId: userId,
        changes: acknowledgementChanges(acknowledged),
      });
    }
    return created;
  });
  await announceSupplier("supplier.created", row, userId);
  return row;
}

/** Locks the supplier's row for the rest of the transaction. */
export async function lockSupplier(
  tx: Transaction,
  workspaceId: string,
  supplierId: string,
): Promise<SupplierRow> {
  await tx
    .select({ id: supplierTable.id })
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return loadSupplier(tx, workspaceId, supplierId);
}

const sameText = (a: string | null, b: string | null) =>
  (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Writes `fields` on a locked supplier, with its history and approval rule. */
export async function writeSupplierFields(
  tx: Transaction,
  input: {
    supplier: SupplierRow;
    userId: string;
    fields: SupplierFields;
    acknowledgedWarnings?: string[];
    /** Extra history values, for example { imported: true }. */
    history?: Record<string, unknown>;
    /** The import compared the whole file with every supplier already. */
    duplicatesChecked?: boolean;
  },
): Promise<string[]> {
  const { supplier, userId } = input;
  const changes = diffFields(
    supplier,
    { ...supplier, ...input.fields },
    Object.keys(input.fields),
  );
  const changed = Object.keys(changes);
  if (changed.length === 0) return [];

  const problems: PostingProblem[] = [];
  const target = { type: SUPPLIER_RECORD_TYPE, id: supplier.id };
  // Only a real change counts: "acme" to "ACME" is the same company.
  const identityChanged = APPROVED_FIELDS.some(
    (field) =>
      field in changes &&
      !sameText(supplier[field], input.fields[field] ?? null),
  );
  if (identityChanged && supplier.status === "pending") {
    problems.push({
      code: "supplier_approval_open",
      severity: "block",
      message:
        "This supplier is waiting for approval. Withdraw the request before changing its name or tax ID.",
      target,
    });
  }
  const losesApproval = identityChanged && supplier.approvedAt !== null;
  if (losesApproval) {
    problems.push({
      code: "supplier_approval_lost",
      severity: "warn",
      message:
        "The approval covers this name and tax ID. Changing them removes the approval.",
      target,
    });
  }
  if (
    !input.duplicatesChecked &&
    ["name", "website", "email", "taxId"].some((key) => key in changes)
  ) {
    const next = { ...supplier, ...input.fields };
    problems.push(...(await duplicateProblems(tx, supplier.workspaceId, next)));
  }
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );
  await tx
    .update(supplierTable)
    .set({
      ...input.fields,
      ...(losesApproval ? { approvedAt: null, approvedBy: null } : {}),
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(eq(supplierTable.id, supplier.id))
    .catch(rethrowTaken);
  await recordEvent(tx, {
    workspaceId: supplier.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
    action: "updated",
    actorId: userId,
    changes: { ...changes, ...(input.history ?? {}) },
  });
  if (losesApproval) {
    await recordEvent(tx, {
      workspaceId: supplier.workspaceId,
      recordType: SUPPLIER_RECORD_TYPE,
      recordId: supplier.id,
      action: "approval_removed",
      actorId: userId,
      changes: { reason: "details_changed" },
    });
  }
  if (acknowledged.length > 0) {
    await recordEvent(tx, {
      workspaceId: supplier.workspaceId,
      recordType: SUPPLIER_RECORD_TYPE,
      recordId: supplier.id,
      action: "warnings_acknowledged",
      actorId: userId,
      changes: acknowledgementChanges(acknowledged),
    });
  }
  return losesApproval ? [...changed, "approval"] : changed;
}

export async function updateSupplier(input: {
  workspaceId: string;
  supplierId: string;
  userId: string;
  fields: Partial<SupplierInput>;
  acknowledgedWarnings?: string[];
}): Promise<void> {
  const settings = await loadPurchasingSettings(db, input.workspaceId);
  const result = await db.transaction(async (tx) => {
    const supplier = await lockSupplier(
      tx,
      input.workspaceId,
      input.supplierId,
    );
    const fields = cleanSupplierFields(
      input.fields,
      settings.supplierStages,
      supplier.stage,
    );
    const changed = await writeSupplierFields(tx, {
      supplier,
      userId: input.userId,
      fields,
      acknowledgedWarnings: input.acknowledgedWarnings,
    });
    return { supplier, changed };
  });
  if (result.changed.length > 0) {
    await announceSupplier("supplier.updated", result.supplier, input.userId, {
      changed: result.changed,
    });
  }
}

export const SUPPLIER_IN_USE =
  "This supplier has purchase orders, quotes, returns, bills, corrective action requests or outside work, which keep it. Turn the supplier off instead.";

/**
 * How many purchase orders name the supplier, and whether any record keeps
 * it: the tables that hold it by foreign key without a cascade.
 */
export async function supplierUse(supplierId: string) {
  const has = (
    table:
      | typeof supplierQuoteTable
      | typeof supplierReturnTable
      | typeof supplierBillTable
      | typeof supplierCarTable
      | typeof workOrderOutsideTable,
  ) =>
    sql<boolean>`exists (select 1 from ${table} where ${table.supplierId} = ${supplierId})`;
  const [[orders], [others]] = await Promise.all([
    db
      .select({ value: count() })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.supplierId, supplierId)),
    db
      .select({
        kept: sql<boolean>`${has(supplierQuoteTable)} or ${has(supplierReturnTable)} or ${has(supplierBillTable)} or ${has(supplierCarTable)} or ${has(workOrderOutsideTable)}`,
      })
      .from(sql`(select 1) as one`),
  ]);
  const orderCount = orders?.value ?? 0;
  return { orders: orderCount, kept: orderCount > 0 || Boolean(others?.kept) };
}

export async function deleteSupplier(input: {
  workspaceId: string;
  supplierId: string;
  userId: string;
}) {
  const supplier = await db
    .transaction(async (tx) => {
      const row = await lockSupplier(tx, input.workspaceId, input.supplierId);
      if (row.status === "pending") {
        throw new HTTPException(409, {
          message:
            "This supplier is waiting for approval. Withdraw the request first.",
        });
      }
      await tx.delete(supplierTable).where(eq(supplierTable.id, row.id));
      await removeRecordData(tx, {
        workspaceId: row.workspaceId,
        recordType: SUPPLIER_RECORD_TYPE,
        recordId: row.id,
      });
      return row;
    })
    .catch((error: unknown) => {
      // supplierUse names the records that hold the supplier by foreign key.
      if (isForeignKeyViolation(error)) {
        throw new HTTPException(409, { message: SUPPLIER_IN_USE });
      }
      throw error;
    });
  await announceSupplier("supplier.deleted", supplier, input.userId);
  return { id: supplier.id, deleted: true as const };
}

// ---------------------------------------------------------------------------
// Reading

export type SupplierListQuery = {
  q?: string;
  status?: SupplierStatus | "usable" | "all";
  approval?: "approved" | "not_approved";
  stage?: string;
  itemId?: string;
  cursor?: string;
  limit?: number;
};

export function supplierListConditions(
  workspaceId: string,
  query: SupplierListQuery,
) {
  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const status = query.status ?? "all";
  return [
    eq(supplierTable.workspaceId, workspaceId),
    status === "all"
      ? undefined
      : status === "usable"
        ? inArray(supplierTable.status, ["active", "pending"])
        : eq(supplierTable.status, status),
    query.approval === "approved"
      ? sql`${supplierTable.approvedAt} is not null`
      : query.approval === "not_approved"
        ? sql`${supplierTable.approvedAt} is null`
        : undefined,
    query.stage ? eq(supplierTable.stage, query.stage) : undefined,
    query.itemId
      ? sql`exists (select 1 from ${supplierItemTable} where ${supplierItemTable.supplierId} = ${supplierTable.id} and ${supplierItemTable.itemId} = ${query.itemId} and ${supplierItemTable.active})`
      : undefined,
    pattern
      ? or(
          ilike(supplierTable.name, pattern),
          ilike(supplierTable.number, pattern),
          ilike(supplierTable.email, pattern),
          ilike(supplierTable.accountNumber, pattern),
          ilike(supplierTable.externalRef, pattern),
          sql`exists (select 1 from ${supplierContactTable} where ${supplierContactTable.supplierId} = ${supplierTable.id} and (${supplierContactTable.name} ilike ${pattern} or ${supplierContactTable.email} ilike ${pattern}))`,
        )
      : undefined,
  ];
}

const DEFAULT_LIMIT = 50;

function readCursor(cursor: string | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(value) &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // falls through
  }
  return bad("cursor: invalid");
}

/** Suppliers by name, a page at a time. Holds no prices. */
export async function listSuppliers(
  workspaceId: string,
  query: SupplierListQuery,
) {
  const limit = query.limit ?? DEFAULT_LIMIT;
  const after = readCursor(query.cursor);
  const where = supplierListConditions(workspaceId, query);
  const nameSql = sql<string>`lower(${supplierTable.name})`;
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: supplierTable.id,
        number: supplierTable.number,
        name: supplierTable.name,
        sortName: nameSql,
        status: supplierTable.status,
        stage: supplierTable.stage,
        currency: supplierTable.currency,
        approvedAt: supplierTable.approvedAt,
        email: supplierTable.email,
        phone: supplierTable.phone,
        leadTimeDays: supplierTable.leadTimeDays,
        updatedAt: supplierTable.updatedAt,
        contactId: supplierContactTable.id,
        contactName: supplierContactTable.name,
        contactEmail: supplierContactTable.email,
        contactPhone: supplierContactTable.phone,
        itemCount: sql<number>`(select count(*)::int from ${supplierItemTable} where ${supplierItemTable.supplierId} = ${supplierTable.id})`,
      })
      .from(supplierTable)
      .leftJoin(
        supplierContactTable,
        and(
          eq(supplierContactTable.supplierId, supplierTable.id),
          eq(supplierContactTable.isDefault, true),
        ),
      )
      .where(
        and(
          ...where,
          after
            ? sql`(${nameSql}, ${supplierTable.id}) > (${after[0]}, ${after[1]})`
            : undefined,
        ),
      )
      .orderBy(asc(nameSql), asc(supplierTable.id))
      .limit(limit + 1),
    db
      .select({ value: count() })
      .from(supplierTable)
      .where(and(...where)),
  ]);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    suppliers: page.map((row) => ({
      id: row.id,
      number: row.number,
      name: row.name,
      status: row.status,
      approved: row.approvedAt !== null,
      stage: row.stage,
      currency: row.currency,
      email: row.email,
      phone: row.phone,
      leadTimeDays: row.leadTimeDays,
      itemCount: row.itemCount,
      contact: row.contactId
        ? {
            id: row.contactId,
            name: row.contactName ?? "",
            email: row.contactEmail,
            phone: row.contactPhone,
          }
        : null,
      updatedAt: row.updatedAt,
    })),
    total: total?.value ?? 0,
    nextCursor:
      rows.length > limit && last
        ? Buffer.from(JSON.stringify([last.sortName, last.id])).toString(
            "base64url",
          )
        : null,
  };
}

/** The supplier's approval task, hidden with its project. */
async function approvalTask(taskId: string | null, hidden: readonly string[]) {
  if (!taskId) return null;
  const [task] = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
      statusName: columnTable.name,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(
      and(
        eq(taskTable.id, taskId),
        sql`${taskTable.deletedAt} is null and ${projectTable.deletedAt} is null`,
      ),
    )
    .limit(1);
  if (!task) return null;
  if ((await withUnreadTasks(hidden)).includes(task.projectId)) return null;
  return {
    id: task.id,
    projectId: task.projectId,
    key: formatTaskKey(task.slug, task.number),
    title: task.title,
    statusName: task.statusName,
  };
}

export type SupplierViewer = {
  hiddenProjectIds: readonly string[];
  can: {
    update: boolean;
    approve: boolean;
    delete: boolean;
    readOrders: boolean;
  };
};

/** A supplier with its contacts and addresses. Holds no prices. */
export async function supplierDetail(
  workspaceId: string,
  supplierId: string,
  viewer: SupplierViewer,
) {
  const supplier = await loadSupplier(db, workspaceId, supplierId);
  const [contacts, locations, [items], use, settings, policy, task, people] =
    await Promise.all([
      db
        .select()
        .from(supplierContactTable)
        .where(eq(supplierContactTable.supplierId, supplierId))
        .orderBy(
          desc(supplierContactTable.isDefault),
          asc(sql`lower(${supplierContactTable.name})`),
        ),
      db
        .select()
        .from(supplierLocationTable)
        .where(eq(supplierLocationTable.supplierId, supplierId))
        .orderBy(
          desc(supplierLocationTable.isDefault),
          asc(sql`lower(${supplierLocationTable.name})`),
        ),
      db
        .select({ value: count() })
        .from(supplierItemTable)
        .where(eq(supplierItemTable.supplierId, supplierId)),
      supplierUse(supplierId),
      loadPurchasingSettings(db, workspaceId),
      requiredApprovalsFor(db, {
        workspaceId,
        recordType: SUPPLIER_RECORD_TYPE,
      }),
      approvalTask(supplier.approvalTaskId, viewer.hiddenProjectIds),
      db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(
          inArray(
            userTable.id,
            [supplier.approvedBy, supplier.createdBy].filter(
              (id): id is string => Boolean(id),
            ),
          ),
        ),
    ]);
  const person = (id: string | null) =>
    people.find((row) => row.id === id) ?? null;
  const approved = supplier.approvedAt !== null;
  const actions = allowedActions(
    supplierMachine,
    supplier.status,
    () => viewer.can.approve,
  ).filter((action) => {
    if (action === "approve") return !approved && !policy;
    if (action === "submit") return viewer.can.update && !approved;
    if (action === "reject") return true;
    return viewer.can.update;
  });
  return {
    id: supplier.id,
    number: supplier.number,
    name: supplier.name,
    status: supplier.status,
    stage: supplier.stage,
    currency: supplier.currency,
    website: supplier.website,
    phone: supplier.phone,
    email: supplier.email,
    paymentTerms: supplier.paymentTerms,
    shippingMethod: supplier.shippingMethod,
    incoterm: supplier.incoterm,
    carrier: supplier.carrier,
    leadTimeDays: supplier.leadTimeDays,
    accountNumber: supplier.accountNumber,
    taxId: supplier.taxId,
    notes: supplier.notes,
    externalRef: supplier.externalRef,
    approval: {
      approved,
      approvedAt: supplier.approvedAt,
      approvedBy: person(supplier.approvedBy),
      /** Orders go to approved suppliers only in this workspace. */
      required: settings.requireApprovedSupplier,
      /** The policy that decides, instead of one person's say. */
      policyName: policy?.policyName ?? null,
      task,
    },
    contacts: contacts.map(shapeContact),
    locations: locations.map(shapeLocation),
    itemCount: items?.value ?? 0,
    orderCount: viewer.can.readOrders ? use.orders : null,
    stages: settings.supplierStages,
    canDelete: viewer.can.delete && !use.kept,
    allowedActions: actions,
    createdAt: supplier.createdAt,
    createdBy: person(supplier.createdBy),
    updatedAt: supplier.updatedAt,
  };
}

export function shapeContact(row: typeof supplierContactTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    isDefault: row.isDefault,
  };
}

export function shapeLocation(row: typeof supplierLocationTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    isDefault: row.isDefault,
  };
}
