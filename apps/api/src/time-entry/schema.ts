import { z } from "../openapi";

const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

// Date.parse alone accepts impossible calendar dates like 2024-02-31, so the
// round-trip through UTC getters rejects anything the calendar rolled over.
function isIsoTimestamp(value: string) {
  if (!ISO_TIMESTAMP.test(value) || Number.isNaN(Date.parse(value))) {
    return false;
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);

  // "26" typed as a year is the year 0026: no work was done then.
  return (
    year >= 1900 &&
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

const timestamp = z
  .string()
  .refine(isIsoTimestamp, "Expected an ISO 8601 timestamp")
  .openapi({ format: "date-time", example: "2026-01-31T09:00:00Z" });

export const taskIdParam = z.object({ taskId: z.string() });

export const timeEntryParam = z.object({ id: z.string() });

export const createTimeEntryBody = z.object({
  taskId: z.string(),
  startTime: timestamp,
  endTime: timestamp.optional().openapi({
    description: "Omit to start an open-ended entry that is still running.",
  }),
  description: z.string().optional(),
  billable: z.boolean().optional().openapi({
    description:
      "Whether the time is billable to the customer. Omitted: on a service job's task whether the customer pays for the job, else the workspace's Costing default while the Costing app is on, otherwise false.",
  }),
});

export const updateTimeEntryBody = z.object({
  startTime: timestamp,
  endTime: timestamp.optional(),
  description: z.string().optional(),
  billable: z.boolean().optional().openapi({
    description: "Omitted keeps the entry's billable flag.",
  }),
});

export const runningTimeEntryQuery = z.object({
  workspaceId: z.string().min(1),
});

export const timeReportQuery = z.object({
  workspaceId: z.string().min(1),
  projectIds: z.string().optional().openapi({
    description:
      "Comma-separated project ids (1–100). Omitted means every non-archived project of the workspace.",
  }),
  timeZone: z.string().max(64).optional().openapi({
    description:
      "IANA time zone for local days. Default: the workspace's time zone.",
  }),
  from: z.string().min(1).max(32).openapi({
    description: "First local day, YYYY-MM-DD (inclusive).",
  }),
  to: z.string().min(1).max(32).openapi({
    description: "Last local day, YYYY-MM-DD (inclusive).",
  }),
});
