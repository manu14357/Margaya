import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess, recordViewer } from "../app-record/access";
import { getAppRecordType, visibleSummaries } from "../app-record/registry";
import db from "../database";
import {
  assetTable,
  type CustomerFileKind,
  customerSharedFileTable,
  recordAttachmentTable,
  salesInvoiceTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceReturnTable,
  serviceUnitTable,
  userTable,
} from "../database/schema";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
} from "../record-file/service";
import { bad } from "../supplier/clean";
import { PDF_TYPE } from "../utils/asset-response";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { publishCustomerChange, recordEvent } from "./platform";
import { loadCustomer } from "./service";
import { CUSTOMER_RECORD_TYPE } from "./types";

// "Share with customer": the mark that lets a file of one of the customer's
// own records appear on its portal and status pages. Only images and PDFs,
// and only a file the person sharing it may open.

const SHAREABLE_IMAGES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** The only file types a customer's page serves. */
export function isShareableType(mimeType: string): boolean {
  const type = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  return type === PDF_TYPE || SHAREABLE_IMAGES.has(type);
}

export const SHARED_FILE_RECORDS = [
  "customer",
  "sales_quote",
  "sales_order",
  "sales_invoice",
  "service_job",
  "service_unit",
  "service_return",
] as const;
export type SharedFileRecord = (typeof SHARED_FILE_RECORDS)[number];

const TABLES = {
  sales_quote: salesQuoteTable,
  sales_order: salesOrderTable,
  sales_invoice: salesInvoiceTable,
  service_job: serviceJobTable,
  service_unit: serviceUnitTable,
  service_return: serviceReturnTable,
} as const;

type FileRef = {
  workspaceId: string;
  customerId: string;
  recordType: SharedFileRecord;
  recordId: string;
  fileKind: CustomerFileKind;
  fileId: string;
};

const notFound = (message: string) => new HTTPException(404, { message });
const NO_FILE = "File not found";
const NO_RECORD = "Record not found";

/** The record is this customer's: 404 otherwise. */
async function assertOwnRecord(ref: FileRef) {
  if (ref.recordType === "customer") {
    if (ref.recordId !== ref.customerId) throw notFound(NO_RECORD);
    return;
  }
  const table = TABLES[ref.recordType];
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(
      and(
        eq(table.id, ref.recordId),
        eq(table.workspaceId, ref.workspaceId),
        eq(table.customerId, ref.customerId),
      ),
    )
    .limit(1);
  if (!row) throw notFound(NO_RECORD);
}

async function fileOf(c: Context, ref: FileRef) {
  if (ref.fileKind === "record_file") {
    const file = await loadRecordFile(ref.workspaceId, ref.fileId);
    if (
      !file ||
      file.recordType !== ref.recordType ||
      file.recordId !== ref.recordId ||
      !canReadFile(file, await memberRole(c.get("userId"), ref.workspaceId))
    ) {
      throw notFound(NO_FILE);
    }
    return { name: file.fileName, mimeType: file.mimeType };
  }
  // A service job keeps its files on its task.
  const [file] =
    ref.recordType === "service_job"
      ? await db
          .select({ name: assetTable.filename, mimeType: assetTable.mimeType })
          .from(assetTable)
          .innerJoin(
            serviceJobTable,
            eq(serviceJobTable.taskId, assetTable.taskId),
          )
          .where(
            and(
              eq(assetTable.id, ref.fileId),
              eq(assetTable.workspaceId, ref.workspaceId),
              eq(assetTable.surface, "attachment"),
              eq(serviceJobTable.id, ref.recordId),
            ),
          )
          .limit(1)
      : [];
  if (!file) throw notFound(NO_FILE);
  return file;
}

const changed = (workspaceId: string, customerId: string) =>
  publishCustomerChange({
    workspaceId,
    recordType: CUSTOMER_RECORD_TYPE,
    recordId: customerId,
  });

export async function shareFile(c: Context, ref: FileRef): Promise<void> {
  const { workspaceId, customerId } = ref;
  await loadCustomer(db, workspaceId, customerId);
  await assertRecordAccess(c, { ...ref, need: "read" });
  await assertOwnRecord(ref);
  const file = await fileOf(c, ref);
  if (!isShareableType(file.mimeType)) {
    bad("Only images and PDFs can be shared with a customer");
  }
  const userId: string = c.get("userId");
  await db.transaction(async (tx) => {
    const [added] = await tx
      .insert(customerSharedFileTable)
      .values({ ...ref, createdBy: userId })
      .onConflictDoNothing()
      .returning({ id: customerSharedFileTable.id });
    if (!added) return;
    await recordEvent(tx, {
      workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId: customerId,
      action: "file_shared",
      actorId: userId,
      changes: { file: file.name },
    });
  });
  await changed(workspaceId, customerId);
}

export async function unshareFile(input: {
  workspaceId: string;
  sharedFileId: string;
  userId: string;
}) {
  const customerId = await db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(customerSharedFileTable)
      .where(
        and(
          eq(customerSharedFileTable.id, input.sharedFileId),
          eq(customerSharedFileTable.workspaceId, input.workspaceId),
        ),
      )
      .returning({ customerId: customerSharedFileTable.customerId });
    if (!removed) throw notFound(NO_FILE);
    await recordEvent(tx, {
      workspaceId: input.workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId: removed.customerId,
      action: "file_unshared",
      actorId: input.userId,
    });
    return removed.customerId;
  });
  await changed(input.workspaceId, customerId);
  return { id: input.sharedFileId, deleted: true as const };
}

export type SharedFileEntry = {
  id: string;
  customerId: string;
  recordType: string;
  recordId: string;
  fileKind: CustomerFileKind;
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  sharedAt: Date;
  sharedBy: { id: string; name: string } | null;
};

/**
 * The files marked for a customer that still exist, newest first. The
 * portal and the status pages read this too, so a file taken away, moved to
 * another record, or no longer an image or PDF is served nowhere.
 */
export async function sharedFiles(input: {
  workspaceId: string;
  customerId?: string;
  recordType?: string;
  recordId?: string;
}): Promise<SharedFileEntry[]> {
  const shared = await db
    .select({
      id: customerSharedFileTable.id,
      customerId: customerSharedFileTable.customerId,
      recordType: customerSharedFileTable.recordType,
      recordId: customerSharedFileTable.recordId,
      fileKind: customerSharedFileTable.fileKind,
      fileId: customerSharedFileTable.fileId,
      sharedAt: customerSharedFileTable.createdAt,
      byId: userTable.id,
      byName: userTable.name,
    })
    .from(customerSharedFileTable)
    .leftJoin(userTable, eq(userTable.id, customerSharedFileTable.createdBy))
    .where(
      and(
        eq(customerSharedFileTable.workspaceId, input.workspaceId),
        input.customerId
          ? eq(customerSharedFileTable.customerId, input.customerId)
          : undefined,
        input.recordType
          ? eq(customerSharedFileTable.recordType, input.recordType)
          : undefined,
        input.recordId
          ? eq(customerSharedFileTable.recordId, input.recordId)
          : undefined,
      ),
    )
    .orderBy(desc(customerSharedFileTable.createdAt))
    .limit(500);
  const idsOf = (kind: CustomerFileKind) =>
    shared.filter((row) => row.fileKind === kind).map((row) => row.fileId);
  const recordFileIds = idsOf("record_file");
  const attachmentIds = idsOf("task_attachment");
  const [recordFiles, attachments] = await Promise.all([
    recordFileIds.length === 0
      ? []
      : db
          .select({
            id: recordAttachmentTable.id,
            owner: recordAttachmentTable.recordId,
            fileName: recordAttachmentTable.fileName,
            mimeType: recordAttachmentTable.mimeType,
            size: recordAttachmentTable.size,
          })
          .from(recordAttachmentTable)
          .where(
            and(
              eq(recordAttachmentTable.workspaceId, input.workspaceId),
              inArray(recordAttachmentTable.id, recordFileIds),
            ),
          ),
    attachmentIds.length === 0
      ? []
      : db
          .select({
            id: assetTable.id,
            owner: serviceJobTable.id,
            fileName: assetTable.filename,
            mimeType: assetTable.mimeType,
            size: assetTable.size,
          })
          .from(assetTable)
          .innerJoin(
            serviceJobTable,
            eq(serviceJobTable.taskId, assetTable.taskId),
          )
          .where(
            and(
              eq(assetTable.workspaceId, input.workspaceId),
              inArray(assetTable.id, attachmentIds),
            ),
          ),
  ]);
  return shared.flatMap(({ byId, byName, ...row }) => {
    const files = row.fileKind === "record_file" ? recordFiles : attachments;
    const file = files.find(
      (entry) => entry.id === row.fileId && entry.owner === row.recordId,
    );
    if (!file || !isShareableType(file.mimeType)) return [];
    return [
      {
        ...row,
        fileName: file.fileName,
        mimeType: file.mimeType,
        size: file.size,
        sharedBy: byId ? { id: byId, name: byName ?? "" } : null,
      },
    ];
  });
}

/** `sharedFiles`, without those of records the caller may not see. */
export async function visibleSharedFiles(
  c: Context,
  input: Parameters<typeof sharedFiles>[0],
) {
  const files = await sharedFiles(input);
  const viewer = await recordViewer(c.get("userId"), input.workspaceId);
  const seen = new Map<string, { number: string | null; title: string }>();
  for (const type of new Set(files.map((file) => file.recordType))) {
    const definition = getAppRecordType(type);
    if (
      !definition ||
      !(await hasWorkspacePermission(c, definition.permissions.read))
    ) {
      continue;
    }
    const ids = files
      .filter((file) => file.recordType === type)
      .map((file) => file.recordId);
    const loaded = await definition.load(input.workspaceId, [...new Set(ids)]);
    for (const summary of await visibleSummaries(
      definition,
      viewer,
      loaded.values(),
    )) {
      seen.set(`${type}:${summary.id}`, summary);
    }
  }
  return files.flatMap((file) => {
    const record = seen.get(`${file.recordType}:${file.recordId}`);
    return record
      ? [{ ...file, recordNumber: record.number, recordTitle: record.title }]
      : [];
  });
}
