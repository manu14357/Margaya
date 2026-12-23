import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { customerContactTable } from "../database/schema";
import { publishServiceChange } from "../service/platform";
import { loadServiceSettings } from "../service/settings";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { registerSharedRecord } from "../share-link/registry";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  loadServiceJob,
  lockServiceJob,
  SERVICE_JOB_NOT_FOUND,
} from "./service";

// The status page of a job, behind a link anybody who handles the job may
// make. The estimate's link is made by sending the estimate, which fixes
// what it shows; it is never made here.

const rights = {
  read: { service_job: ["read"] },
  share: { service_job: ["update"] },
};

registerSharedRecord(SERVICE_JOB_RECORD_TYPE, {
  ...rights,
  // The status page has no prices.
  showsHiddenPrices: async () => false,
  // A restricted project's role caps the workspace role here as anywhere:
  // 404 for a job out of sight, 403 when the project role withholds the right.
  projectOf: async (c, ref, right) => {
    const job = await loadServiceJob(db, ref.workspaceId, ref.recordId);
    await assertProjectPermission(c, job.projectId, rights[right], {
      notFound: SERVICE_JOB_NOT_FOUND,
      forbidden:
        right === "share"
          ? "Your role can't share jobs in this project"
          : "Your role can't see jobs in this project",
    });
    return job.projectId;
  },
  lockShareable: async (tx, ref) => {
    const job = await lockServiceJob({ tx }, ref.workspaceId, ref.recordId);
    if (ref.kind !== "service_status") {
      throw new HTTPException(422, {
        message: "Send the estimate to make its link",
      });
    }
    if (job.status === "cancelled") {
      throw new HTTPException(422, {
        message: "A cancelled job can't be shared",
      });
    }
    const [contact] = job.contactId
      ? await tx
          .select({
            name: customerContactTable.name,
            email: customerContactTable.email,
          })
          .from(customerContactTable)
          .where(eq(customerContactTable.id, job.contactId))
          .limit(1)
      : [];
    return { contact: contact ?? null };
  },
  publish: (ref) =>
    publishServiceChange({ recordType: SERVICE_JOB_RECORD_TYPE, ...ref }),
  defaultDays: async (tx, workspaceId) =>
    (await loadServiceSettings(tx, workspaceId)).shareLinkDays,
});
