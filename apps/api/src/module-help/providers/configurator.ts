import { eq } from "drizzle-orm";
import {
  complianceSubstanceTable,
  configuratorFamilyTable,
  materialPropertyTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// The Configurator page, under Items: first steps only. Each is done once
// the workspace has one configurable item, material property or substance.

registerModuleHelp({
  appKey: "configurator",
  steps: [
    {
      key: "firstFamily",
      done: (workspaceId) =>
        exists(
          configuratorFamilyTable,
          eq(configuratorFamilyTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "materialProperty",
      done: (workspaceId) =>
        exists(
          materialPropertyTable,
          eq(materialPropertyTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "substance",
      done: (workspaceId) =>
        exists(
          complianceSubstanceTable,
          eq(complianceSubstanceTable.workspaceId, workspaceId),
        ),
    },
  ],
});
