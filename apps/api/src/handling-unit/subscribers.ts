import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import {
  HANDLING_UNIT_EVENTS,
  HANDLING_UNIT_RECORD_TYPE,
  HANDLING_UNITS_HINT,
  type HandlingUnitEventData,
} from "./types";

// Every handling unit change tells members who may read stock
// (HANDLING_UNITS_CHANGED with the unit's id); screens refetch. Quantities
// never travel. The audit log keeps moves and the prefix setting.

for (const eventName of HANDLING_UNIT_EVENTS) {
  if (eventName === "handling_unit.settings_changed") continue;
  void subscribeToEvent<HandlingUnitEventData>(eventName, async (data) => {
    if (!data?.workspaceId || !data.unitId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: HANDLING_UNITS_HINT,
        recordType: HANDLING_UNIT_RECORD_TYPE,
        recordId: data.unitId,
      },
      [{ stock: ["read"] }],
    );
  });
}

void subscribeToEvent<HandlingUnitEventData>(
  "handling_unit.moved",
  async (data) => {
    if (!data?.workspaceId || !data.unitId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: "handling_unit.moved" satisfies AuditAction,
        target: {
          type: HANDLING_UNIT_RECORD_TYPE,
          id: data.unitId,
          label: data.number,
        },
        metadata: { siteId: data.siteId },
        actor: { userId: data.userId },
      }),
    );
  },
);

void subscribeToEvent<{
  workspaceId: string;
  userId: string;
  fields: string[];
}>("handling_unit.settings_changed", async (data) => {
  if (!data?.workspaceId) return;
  await trackAudit(() =>
    recordAudit({
      workspaceId: data.workspaceId,
      action: "handling_unit.settings_changed" satisfies AuditAction,
      target: { type: "workspace", id: data.workspaceId },
      metadata: { fields: data.fields },
      actor: { userId: data.userId },
    }),
  );
  await hintRecordReaders(
    { workspaceId: data.workspaceId, type: HANDLING_UNITS_HINT },
    [{ stock: ["read"] }],
  );
});
