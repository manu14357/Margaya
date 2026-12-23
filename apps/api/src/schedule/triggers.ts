import { CALENDAR_CHANGED_EVENT } from "../calendar/changed";
import db from "../database";
import { subscribeToEvent } from "../events";
import { INVENTORY_APP_KEY, STOCK_CHANGED_EVENT } from "../inventory/types";
import { MACHINE_STATE_EVENT } from "../machine-signal/types";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { PEOPLE_APP_KEY, PEOPLE_CHANGED_EVENT } from "../people/types";
import {
  PRODUCTION_APP_KEY,
  PRODUCTION_CHANGED_EVENT,
  WORK_ORDER_RECORD_TYPE,
} from "../production/types";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  PURCHASING_CHANGED_EVENT,
} from "../purchasing/types";
import type { StaleReason } from "./codes";
import { loadScheduleSettings } from "./load";
import { isScheduleAppOn } from "./platform";
import { type ReplanCause, requestReplan } from "./service";
import { SCHEDULING_APP_KEY } from "./types";

// What makes the plan older than the facts. The folders that change things
// publish their own events and know nothing of the schedule.

type Data = Record<string, unknown>;

const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;

/** Asks for a plan when the event means something to it. */
function replanOn(
  event: string,
  causeOf: (data: Data) => ReplanCause | null | Promise<ReplanCause | null>,
) {
  void subscribeToEvent<Data>(event, async (data) => {
    const workspaceId = text(data?.workspaceId);
    if (!workspaceId || !(await isScheduleAppOn(workspaceId))) return;
    const cause = await causeOf(data);
    if (cause) await requestReplan(null, workspaceId, cause);
  });
}
const always = (reason: StaleReason) => () => ({ reason });

// Orders, operations, time and pieces.
replanOn(PRODUCTION_CHANGED_EVENT, (data) =>
  data.recordType === WORK_ORDER_RECORD_TYPE
    ? {
        reason: data.operationId ? "progress" : "order",
        workOrderId: text(data.recordId),
      }
    : null,
);
// Running time is work done, also when nobody reports it.
replanOn(MACHINE_STATE_EVENT, (data) => ({
  reason: "machine",
  workCenterId: text(data.workCenterId),
}));

for (const event of [
  "maintenance.order_created",
  "maintenance.order_updated",
  "maintenance.order_status_changed",
  "maintenance.order_deleted",
]) {
  replanOn(event, always("maintenance"));
}

for (const event of [
  CALENDAR_CHANGED_EVENT,
  "maintenance.work_center_created",
  "maintenance.work_center_updated",
  "maintenance.work_center_deleted",
  "maintenance.work_centers_imported",
  "site.updated",
  "site.archived",
]) {
  replanOn(event, always("calendar"));
}
replanOn("workspace.settings_updated", ({ changed }) =>
  Array.isArray(changed) &&
  ["timezone", "workingDays", "holidays"].some((key) => changed.includes(key))
    ? { reason: "calendar" }
    : null,
);
replanOn("maintenance.process_changed", always("settings"));

replanOn(PEOPLE_CHANGED_EVENT, async (data) => {
  // Shifts are hours of work centers, whoever works them.
  if (data.recordType === "people") return { reason: "people" };
  if (data.recordType !== "absence" && data.recordType !== "skill") return null;
  const settings = await loadScheduleSettings(db, String(data.workspaceId));
  return settings.skillsRequired || settings.staffingRequired
    ? { reason: "people" }
    : null;
});

const whenWaiting = async (data: Data): Promise<ReplanCause | null> => {
  const settings = await loadScheduleSettings(db, String(data.workspaceId));
  return settings.waitForMaterial ? { reason: "material" } : null;
};
replanOn(STOCK_CHANGED_EVENT, whenWaiting);
replanOn(PURCHASING_CHANGED_EVENT, (data) =>
  data.recordType === PURCHASE_ORDER_RECORD_TYPE ? whenWaiting(data) : null,
);

const PLANNED_FROM: readonly string[] = [
  SCHEDULING_APP_KEY,
  PRODUCTION_APP_KEY,
  MAINTENANCE_APP_KEY,
  PEOPLE_APP_KEY,
  INVENTORY_APP_KEY,
];
for (const event of ["workspace.app_enabled", "workspace.app_disabled"]) {
  replanOn(event, ({ appKey }) =>
    PLANNED_FROM.includes(String(appKey)) ? { reason: "settings" } : null,
  );
}
