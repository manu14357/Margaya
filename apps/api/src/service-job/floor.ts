import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  itemTable,
  projectTable,
  serviceJobTable,
  serviceUnitTable,
  taskTable,
  unitTable,
} from "../database/schema";
import { isInventoryAppOn } from "../inventory/platform";
import { notHiddenProject } from "../project/visibility";
import { normalizeScanCode, workspacePathOf } from "../scan/resolve";
import { escapeLikePattern } from "../search/like-pattern";
import { unitOfAsset } from "../service-unit/units";
import { isLiveJob, type JobReader, jobMatches, jobsByIds } from "./queries";
import { isStocked } from "./used";

// What a technician types or scans: a job, the unit in front of them, a
// customer, or the part they take. Names and numbers only; reading only.

const MAX_JOBS = 20;
const MAX_FOUND = 10;
const MAX_PARTS = 20;

const matches = (text: string) => `%${escapeLikePattern(text)}%`;

/** The record a label's link names. */
async function linked(code: string, reader: JobReader, origins: string[]) {
  const path = workspacePathOf(code, reader.workspaceId, origins);
  if (!path) return {};
  const [page = ""] = path.split("?");
  const id = (pattern: RegExp) => pattern.exec(page)?.[1];
  const asset = id(/^assets\/([^/]+)$/);
  return {
    job: id(/^service\/(?:jobs|floor)\/([^/]+)$/),
    unit:
      id(/^service\/units\/([^/]+)$/) ??
      (asset ? (await unitOfAsset(reader.workspaceId, asset))?.id : undefined),
    item: id(/^items\/item\/([^/]+)$/),
  };
}

export async function floorFind(
  reader: JobReader & {
    /**
     * Units and customers belong to no project, so whoever is limited to
     * some projects only finds jobs.
     */
    jobsOnly: boolean;
    origins: string[];
  },
  raw: string,
) {
  const { workspaceId } = reader;
  const code = normalizeScanCode(raw);
  const link = await linked(code, reader, reader.origins);
  const named = link.job ?? link.unit;
  const pattern = matches(code);
  const [jobs, units, customers] = await Promise.all([
    db
      .select({ id: serviceJobTable.id })
      .from(serviceJobTable)
      .innerJoin(
        customerTable,
        eq(customerTable.id, serviceJobTable.customerId),
      )
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(
        serviceUnitTable,
        eq(serviceUnitTable.id, serviceJobTable.unitId),
      )
      .where(
        and(
          eq(serviceJobTable.workspaceId, workspaceId),
          isLiveJob,
          notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
          link.job
            ? eq(serviceJobTable.id, link.job)
            : link.unit
              ? eq(serviceJobTable.unitId, link.unit)
              : jobMatches(code),
        ),
      )
      .orderBy(
        sql`${serviceJobTable.status} in ('completed', 'cancelled')`,
        desc(sql`lower(${serviceJobTable.number}) = lower(${code})`),
        desc(serviceJobTable.createdAt),
      )
      .limit(MAX_JOBS),
    reader.jobsOnly || link.job
      ? []
      : db
          .select({
            id: serviceUnitTable.id,
            name: serviceUnitTable.name,
            serialNumber: serviceUnitTable.serialNumber,
            customer: {
              id: customerTable.id,
              number: customerTable.number,
              name: customerTable.name,
            },
          })
          .from(serviceUnitTable)
          .innerJoin(
            customerTable,
            eq(customerTable.id, serviceUnitTable.customerId),
          )
          .where(
            and(
              eq(serviceUnitTable.workspaceId, workspaceId),
              sql`${serviceUnitTable.status} <> 'retired'`,
              link.unit
                ? eq(serviceUnitTable.id, link.unit)
                : or(
                    ilike(serviceUnitTable.serialNumber, pattern),
                    ilike(serviceUnitTable.name, pattern),
                    ilike(customerTable.name, pattern),
                  ),
            ),
          )
          .orderBy(
            desc(
              sql`lower(coalesce(${serviceUnitTable.serialNumber}, '')) = lower(${code})`,
            ),
            asc(serviceUnitTable.name),
          )
          .limit(MAX_FOUND),
    reader.jobsOnly || named
      ? []
      : db
          .select({
            id: customerTable.id,
            number: customerTable.number,
            name: customerTable.name,
          })
          .from(customerTable)
          .where(
            and(
              eq(customerTable.workspaceId, workspaceId),
              sql`${customerTable.status} <> 'inactive'`,
              or(
                ilike(customerTable.name, pattern),
                ilike(customerTable.number, pattern),
              ),
            ),
          )
          .orderBy(asc(customerTable.name))
          .limit(MAX_FOUND),
  ]);
  return {
    jobs: await jobsByIds(
      reader,
      jobs.map((job) => job.id),
    ),
    units,
    customers,
    canCreate: !reader.jobsOnly,
  };
}

/** Items in use that a typed or scanned text names; every one without it. */
export async function floorParts(
  reader: JobReader & { origins: string[] },
  raw: string,
) {
  const { workspaceId } = reader;
  const code = normalizeScanCode(raw);
  const { item } = await linked(code, reader, reader.origins);
  const pattern = matches(code);
  const [rows, inventoryOn] = await Promise.all([
    db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        kind: itemTable.kind,
        tracking: itemTable.tracking,
        unit: unitTable.code,
        decimals: unitTable.decimals,
      })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          eq(itemTable.active, true),
          sql`${itemTable.revisionStatus} <> 'obsolete'`,
          item
            ? eq(itemTable.id, item)
            : or(
                ilike(itemTable.number, pattern),
                ilike(itemTable.name, pattern),
              ),
        ),
      )
      .orderBy(
        desc(sql`lower(${itemTable.number}) = lower(${code})`),
        asc(itemTable.number),
      )
      .limit(MAX_PARTS),
    isInventoryAppOn(workspaceId),
  ]);
  return {
    items: rows.map(({ kind, ...row }) => ({
      ...row,
      fromStock: inventoryOn && isStocked({ kind, tracking: row.tracking }),
    })),
  };
}
