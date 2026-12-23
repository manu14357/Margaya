import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  projectTable,
  serviceJobTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { SERVICE_APP_KEY, SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { exportJobs, isLiveJob, type JobFilter, jobMatches } from "./queries";
import { reportDocument } from "./report-pdf";
import { filterFields } from "./schema";

// Service jobs for the shared record services: task links, history, files,
// search, favourites, scan, the CSV of the list and the service report. A
// job shows to whoever sees its task's project.

const SEARCH_MAX = 50;

function selectJobs(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: serviceJobTable.id,
      number: serviceJobTable.number,
      title: taskTable.title,
      customer: customerTable.name,
      status: serviceJobTable.status,
      createdAt: serviceJobTable.createdAt,
      projectId: taskTable.projectId,
    })
    .from(serviceJobTable)
    .innerJoin(customerTable, eq(customerTable.id, serviceJobTable.customerId))
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(serviceUnitTable, eq(serviceUnitTable.id, serviceJobTable.unitId))
    .where(and(eq(serviceJobTable.workspaceId, workspaceId), isLiveJob, where));
}

const summary = (
  row: Awaited<ReturnType<typeof selectJobs>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: `${row.customer}: ${row.title}`,
  status: row.status,
  path: `service/jobs/${row.id}`,
  archived: row.status === "completed" || row.status === "cancelled",
  createdAt: row.createdAt,
  projectId: row.projectId,
});

registerAppRecordType({
  type: SERVICE_JOB_RECORD_TYPE,
  appKey: SERVICE_APP_KEY,
  permissions: {
    read: { service_job: ["read"] },
    update: { service_job: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectJobs(
      workspaceId,
      inArray(serviceJobTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectJobs(
      workspaceId,
      sql`lower(${serviceJobTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const rows = await selectJobs(workspaceId, jobMatches(text))
      .orderBy(
        desc(sql`lower(${serviceJobTable.number}) = lower(${text})`),
        desc(serviceJobTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
  pdfDocuments: [reportDocument],
  exportList: {
    fileName: "service-jobs",
    columns: [
      "number",
      "title",
      "status",
      "customer_number",
      "customer",
      "unit",
      "serial_number",
      "coverage",
      "place",
      "estimate",
      "customer_reference",
      "due_date",
      "overdue",
      "next_visit",
      "next_person",
      "people",
      "project",
      "created_at",
    ],
    rows: async (workspaceId, query, limit, viewer) => {
      // A filter that doesn't parse is left out, not refused.
      const filter: JobFilter = Object.fromEntries(
        Object.entries(filterFields).flatMap(([key, field]) => {
          const parsed = field.safeParse(query[key]);
          return query[key] && parsed.success ? [[key, parsed.data]] : [];
        }),
      );
      if (filter.personId === "me") filter.personId = viewer.userId;
      const jobs = await exportJobs(
        { workspaceId, hiddenProjectIds: [...viewer.hiddenProjectIds] },
        filter,
        limit,
      );
      return jobs.map((job) => [
        job.number,
        job.title,
        job.status,
        job.customer.number,
        job.customer.name,
        job.unit?.name ?? "",
        job.unit?.serialNumber ?? "",
        job.coverage,
        job.workSite,
        job.estimateStatus,
        job.customerReference ?? "",
        job.dueDate ?? "",
        job.overdue ? "yes" : "",
        job.nextVisit?.day ?? "",
        job.nextVisit?.user.name ?? "",
        job.assignees.map((person) => person.name).join(", "),
        job.project.name,
        job.createdAt.toISOString(),
      ]);
    },
  },
});
