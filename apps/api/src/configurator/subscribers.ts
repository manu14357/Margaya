import { eq } from "drizzle-orm";
import db from "../database";
import { taskTable, workOrderTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import {
  CONFIGURATOR_EVENTS,
  ENGINEERING_HINT,
  ENGINEERING_RECORD_TYPES,
} from "./types";

// The live hints of the configurator and engineering screens:
// ENGINEERING_CHANGED with the record type and id, never an answer, a
// price or a declaration's content, to members who may read items or the
// configurator. A received co-product refreshes the work order through
// PRODUCTION_CHANGED, to members who may read orders and see its project.

type Data = Record<string, unknown> & { workspaceId?: string };

const ITEM_READERS: Need[] = [{ item: ["read"] }, { configurator: ["read"] }];

const str = (value: unknown) =>
  typeof value === "string" && value ? value : null;

function hintOn(
  event: string,
  recordType: string,
  idKey: string | null,
  needs = ITEM_READERS,
) {
  void subscribeToEvent<Data>(event, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: ENGINEERING_HINT,
        recordType,
        recordId: idKey ? str(data[idKey]) : null,
      },
      needs,
    );
  });
}

hintOn(
  CONFIGURATOR_EVENTS.familyChanged,
  ENGINEERING_RECORD_TYPES.family,
  "itemId",
);
hintOn(
  CONFIGURATOR_EVENTS.materialsChanged,
  ENGINEERING_RECORD_TYPES.material,
  null,
);
hintOn(
  CONFIGURATOR_EVENTS.itemMaterialChanged,
  ENGINEERING_RECORD_TYPES.itemMaterial,
  "itemId",
);
hintOn(CONFIGURATOR_EVENTS.settingsChanged, "engineering_settings", null);
hintOn(
  CONFIGURATOR_EVENTS.ebomChanged,
  ENGINEERING_RECORD_TYPES.ebom,
  "itemId",
);
hintOn(CONFIGURATOR_EVENTS.mbomBuilt, ENGINEERING_RECORD_TYPES.ebom, "itemId");
hintOn(
  CONFIGURATOR_EVENTS.mbomReviewed,
  ENGINEERING_RECORD_TYPES.ebom,
  "itemId",
);
hintOn(CONFIGURATOR_EVENTS.imported, "item", null);
hintOn(
  CONFIGURATOR_EVENTS.substancesChanged,
  ENGINEERING_RECORD_TYPES.substance,
  null,
);
hintOn(
  CONFIGURATOR_EVENTS.declarationChanged,
  ENGINEERING_RECORD_TYPES.declaration,
  "declarationId",
);
hintOn(
  CONFIGURATOR_EVENTS.formulaChanged,
  ENGINEERING_RECORD_TYPES.formula,
  "itemId",
);

// A configured quote line: its quote's readers refetch the configurations.
// A configured work order already tells its readers through the order.
void subscribeToEvent<Data>(
  CONFIGURATOR_EVENTS.configurationApplied,
  async (data) => {
    if (!data?.workspaceId || data.recordType !== "sales_quote_line") return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: ENGINEERING_HINT,
        recordType: ENGINEERING_RECORD_TYPES.configuration,
        recordId: str(data.recordId),
      },
      [{ sales_quote: ["read"] }],
    );
  },
);

void subscribeToEvent<Data>(
  CONFIGURATOR_EVENTS.outputReceived,
  async (data) => {
    const workOrderId = str(data?.workOrderId);
    if (!data?.workspaceId || !workOrderId) return;
    let projectId = str(data.projectId);
    if (!projectId) {
      const [row] = await db
        .select({ projectId: taskTable.projectId })
        .from(workOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
        .where(eq(workOrderTable.id, workOrderId))
        .limit(1);
      projectId = row?.projectId ?? null;
    }
    // No project found: nobody can be shown to see it, so nobody hears.
    if (!projectId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PRODUCTION_CHANGED",
        recordType: "work_order",
        recordId: workOrderId,
        projectId,
      },
      [{ work_order: ["read"] }],
    );
  },
);
