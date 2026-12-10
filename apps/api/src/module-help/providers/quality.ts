import { eq } from "drizzle-orm";
import { createItem, deleteItem, loadItem } from "../../asset-register/service";
import {
  calibrationRecordTable,
  gaugeTable,
  qualityIssueTable,
  qualityIssueTypeTable,
} from "../../database/schema";
import { removeGauge, upsertGauge } from "../../quality/gauges";
import { createIssue } from "../../quality/issues";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";
import {
  createSampleProject,
  freeAssetCode,
  sampleText,
  trashSampleProject,
} from "../sample-helpers";

// Quality: first steps and sample data. The sample is an NCR project (from
// the nonconformance template) holding two NCRs, plus one gauge. Removing
// it trashes the project and with it its NCRs (restoring the project from
// the trash is the undo), and deletes the gauge unless someone has
// calibrated it since.

registerModuleHelp({
  appKey: "quality",
  steps: [
    {
      key: "issueType",
      done: (workspaceId) =>
        exists(
          qualityIssueTypeTable,
          eq(qualityIssueTypeTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstIssue",
      done: (workspaceId) =>
        exists(
          qualityIssueTable,
          eq(qualityIssueTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstGauge",
      done: (workspaceId) =>
        exists(gaugeTable, eq(gaugeTable.workspaceId, workspaceId)),
    },
  ],
  sample: {
    loadPermissions: {
      quality_issue: ["create"],
      asset: ["create"],
      gauge: ["update"],
    },
    // The gauge is a register item.
    removePermissions: { asset: ["delete"] },
    load: async ({ workspaceId, userId, locale, track }) => {
      const text = (path: string) => sampleText(locale, `quality.${path}`);
      const project = await createSampleProject({
        workspaceId,
        userId,
        locale,
        templateId: "nonconformance",
        name: text("projectName"),
        slugBase: "SNCR",
      });
      await track("project", project.id);
      const issues = [
        {
          title: text("issueBore"),
          severity: "major" as const,
          source: "internal" as const,
          quantity: 12,
        },
        {
          title: text("issueSupplier"),
          severity: "minor" as const,
          source: "supplier" as const,
          quantity: 40,
        },
      ];
      for (const issue of issues) {
        await createIssue({
          workspaceId,
          caller: { userId, hidden: [] },
          // The loader made this project itself, as an admin.
          probe: async () => "ok",
          body: { projectId: project.id, ...issue },
        });
      }
      const item = await createItem(workspaceId, userId, {
        kind: "asset",
        name: text("gaugeName"),
        code: await freeAssetCode(workspaceId, "SAMPLE-MIC"),
      });
      await track("gauge", item.id);
      await upsertGauge(item, userId, {
        gaugeRole: "working",
        calibrationIntervalDays: 365,
      });
    },
    remove: async ({ recordType, recordId }, { workspaceId, userId }) => {
      if (recordType === "project") {
        return trashSampleProject(recordId, workspaceId, userId);
      }
      const item = await loadItem(recordId);
      if (!item || item.workspaceId !== workspaceId) return "removed";
      if (
        await exists(
          calibrationRecordTable,
          eq(calibrationRecordTable.registerItemId, item.id),
        )
      ) {
        return "kept";
      }
      if (await exists(gaugeTable, eq(gaugeTable.registerItemId, item.id))) {
        await removeGauge(item, userId);
      }
      await deleteItem(item, userId);
      return "removed";
    },
  },
});
