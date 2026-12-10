import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  failureModeTable,
  maintenanceOrderTable,
  maintenancePlanTable,
  workCenterTable,
} from "../../database/schema";
import {
  createFailureMode,
  deleteFailureMode,
  loadFailureMode,
} from "../../maintenance/failure-modes";
import { createOrder, deleteOrder } from "../../maintenance/orders";
import {
  createWorkCenter,
  deleteWorkCenter,
  loadWorkCenter,
} from "../../maintenance/work-centers";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";
import {
  createSampleProject,
  sampleText,
  trashSampleProject,
} from "../sample-helpers";

// Maintenance: first steps and sample data. The sample is two work
// centers, two failure modes and a maintenance project (from the
// maintenance template) with one open order on the press. Removing it
// deletes the order record, the failure modes and the work centers unless
// people's own orders, plans or processes use them now, then trashes the
// project.

/** Creates under `name`, or `name 2`, `name 3`… while the name is taken. */
async function withFreeName<T>(
  name: string,
  create: (name: string) => Promise<T>,
): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await create(n === 1 ? name : `${name} ${n}`);
    } catch (error) {
      const taken = error instanceof HTTPException && error.status === 409;
      if (!taken || n >= 9) throw error;
    }
  }
}

registerModuleHelp({
  appKey: "maintenance",
  steps: [
    {
      key: "workCenter",
      done: (workspaceId) =>
        exists(workCenterTable, eq(workCenterTable.workspaceId, workspaceId)),
    },
    {
      key: "failureMode",
      done: (workspaceId) =>
        exists(failureModeTable, eq(failureModeTable.workspaceId, workspaceId)),
    },
    {
      key: "firstOrder",
      done: (workspaceId) =>
        exists(
          maintenanceOrderTable,
          eq(maintenanceOrderTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "preventivePlan",
      done: (workspaceId) =>
        exists(
          maintenancePlanTable,
          eq(maintenancePlanTable.workspaceId, workspaceId),
        ),
    },
  ],
  sample: {
    // Failure modes are managed with maintenance:delete.
    loadPermissions: {
      maintenance: ["create", "delete"],
      work_center: ["manage"],
    },
    removePermissions: {
      maintenance: ["delete"],
      work_center: ["manage"],
    },
    load: async ({ workspaceId, userId, locale, track }) => {
      const text = (path: string) => sampleText(locale, `maintenance.${path}`);
      const project = await createSampleProject({
        workspaceId,
        userId,
        locale,
        templateId: "maintenance",
        name: text("projectName"),
        slugBase: "SMNT",
      });
      await track("project", project.id);
      const workCenters: string[] = [];
      for (const [key, department] of [
        ["workCenterMill", text("department")],
        ["workCenterPress", text("department")],
      ] as const) {
        const created = await withFreeName(text(key), (name) =>
          createWorkCenter(workspaceId, userId, { name, department }),
        );
        await track("work_center", created.id);
        workCenters.push(created.id);
      }
      const modes: string[] = [];
      for (const key of ["failureLeak", "failureSpindle"]) {
        const created = await withFreeName(text(key), (name) =>
          createFailureMode(workspaceId, userId, { name }),
        );
        await track("failure_mode", created.id);
        modes.push(created.id);
      }
      const order = await createOrder({
        workspaceId,
        projectId: project.id,
        userId,
        input: {
          title: text("orderHose"),
          source: "reactive",
          severity: "support_required",
          impact: "impact",
          workCenterId: workCenters[1] ?? null,
          suspectedFailureModeId: modes[0] ?? null,
        },
      });
      await track("maintenance_order", order.id);
    },
    remove: async ({ recordType, recordId }, { workspaceId, userId }) => {
      switch (recordType) {
        case "project":
          return trashSampleProject(recordId, workspaceId, userId);
        case "maintenance_order": {
          const [order] = await db
            .select()
            .from(maintenanceOrderTable)
            .where(eq(maintenanceOrderTable.id, recordId))
            .limit(1);
          if (!order || order.workspaceId !== workspaceId) return "removed";
          await deleteOrder(order, userId);
          return "removed";
        }
        case "failure_mode": {
          const mode = await loadFailureMode(recordId);
          if (!mode || mode.workspaceId !== workspaceId) return "removed";
          try {
            await deleteFailureMode(mode, userId);
            return "removed";
          } catch (error) {
            if (error instanceof HTTPException && error.status === 409) {
              return "kept";
            }
            throw error;
          }
        }
        case "work_center": {
          const row = await loadWorkCenter(recordId);
          if (!row || row.workspaceId !== workspaceId) return "removed";
          try {
            const result = await deleteWorkCenter(row, userId);
            return result.deleted ? "removed" : "kept";
          } catch (error) {
            if (error instanceof HTTPException && error.status === 409) {
              return "kept";
            }
            throw error;
          }
        }
        default:
          return "removed";
      }
    },
  },
});
