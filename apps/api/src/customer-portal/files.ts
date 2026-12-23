import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  isShareableType,
  type SharedFileEntry,
  sharedFiles,
} from "../customer/shared-files";
import db from "../database";
import {
  assetTable,
  projectTable,
  recordAttachmentTable,
  salesInvoiceTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceReturnTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { isMissingObject, storageUnavailable } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";
import { type PortalScope, portalReads } from "./scope";

// The files a customer may open: marked "shared with the customer", still
// there, an image or a PDF, and on a record that is this customer's today.
// A unit sold on to somebody else takes its files with it.

export type PortalFile = SharedFileEntry & {
  /** The number of the order, job or other record it is on. */
  about: string | null;
};

type Labels = Map<string, string | null>;

async function labelsOf(
  scope: PortalScope,
  recordType: string,
  ids: string[],
): Promise<Labels> {
  const { workspaceId, customerId } = scope;
  // Never a file of a record the link's maker may not read.
  if (!portalReads(scope, recordType)) return new Map();
  const own = <
    Table extends
      | typeof salesQuoteTable
      | typeof salesOrderTable
      | typeof salesInvoiceTable
      | typeof serviceReturnTable,
  >(
    table: Table,
  ) =>
    db
      .select({ id: table.id, label: table.number })
      // biome-ignore lint/suspicious/noExplicitAny: one query, four tables
      .from(table as any)
      .where(
        and(
          inArray(table.id, ids),
          eq(table.workspaceId, workspaceId),
          eq(table.customerId, customerId),
        ),
      );
  const rows: { id: string; label: string | null }[] = await (async () => {
    switch (recordType) {
      case "customer":
        return ids
          .filter((id) => id === customerId)
          .map((id) => ({ id, label: null }));
      case "sales_quote":
        return scope.sales ? own(salesQuoteTable) : [];
      case "sales_order":
        return scope.sales ? own(salesOrderTable) : [];
      case "sales_invoice":
        return own(salesInvoiceTable);
      case "service_return":
        return scope.service ? own(serviceReturnTable) : [];
      case "service_unit":
        return scope.service
          ? db
              .select({
                id: serviceUnitTable.id,
                label: serviceUnitTable.serialNumber,
              })
              .from(serviceUnitTable)
              .where(
                and(
                  inArray(serviceUnitTable.id, ids),
                  eq(serviceUnitTable.workspaceId, workspaceId),
                  eq(serviceUnitTable.customerId, customerId),
                ),
              )
          : [];
      case "service_job":
        return scope.service
          ? db
              .select({
                id: serviceJobTable.id,
                label: serviceJobTable.number,
              })
              .from(serviceJobTable)
              .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
              .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
              .where(
                and(
                  inArray(serviceJobTable.id, ids),
                  eq(serviceJobTable.workspaceId, workspaceId),
                  eq(serviceJobTable.customerId, customerId),
                  isNull(taskTable.deletedAt),
                  isNull(projectTable.deletedAt),
                  notHiddenProject(
                    projectTable.id,
                    scope.maker?.projectsOut ?? [],
                  ),
                ),
              )
          : [];
      default:
        return [];
    }
  })();
  return new Map(rows.map((row) => [row.id, row.label]));
}

export async function portalFiles(scope: PortalScope): Promise<PortalFile[]> {
  const files = await sharedFiles({
    workspaceId: scope.workspaceId,
    customerId: scope.customerId,
  });
  const labels = new Map<string, Labels>();
  for (const type of new Set(files.map((file) => file.recordType))) {
    const ids = files
      .filter((file) => file.recordType === type)
      .map((file) => file.recordId);
    labels.set(type, await labelsOf(scope, type, [...new Set(ids)]));
  }
  return files.flatMap((file) => {
    const own = labels.get(file.recordType);
    return own?.has(file.recordId)
      ? [{ ...file, about: own.get(file.recordId) ?? null }]
      : [];
  });
}

const bareType = (type: string) =>
  type.toLowerCase().split(";")[0]?.trim() ?? "";

/** The bytes of one shared file; null when this customer may not have it. */
export async function openPortalFile(scope: PortalScope, sharedFileId: string) {
  const file = (await portalFiles(scope)).find(
    (entry) => entry.id === sharedFileId,
  );
  if (!file) return null;
  const table =
    file.fileKind === "record_file" ? recordAttachmentTable : assetTable;
  const [stored] = await db
    .select({ key: table.objectKey })
    .from(table)
    .where(
      and(eq(table.id, file.fileId), eq(table.workspaceId, scope.workspaceId)),
    )
    .limit(1);
  if (!stored) return null;
  // Gone answers like a file never shared; storage that is down, 503.
  const object = await getPrivateObject(stored.key).catch((error) => {
    if (isMissingObject(error)) return null;
    throw storageUnavailable();
  });
  if (!object) return null;
  // What the store says it is wins over what was noted at upload.
  const contentType = bareType(object.contentType || file.mimeType);
  if (!isShareableType(contentType)) {
    if (object.body instanceof ReadableStream) await object.body.cancel();
    return null;
  }
  return {
    name: file.fileName,
    contentType,
    size: object.contentLength,
    body: object.body as ReadableStream,
  };
}
