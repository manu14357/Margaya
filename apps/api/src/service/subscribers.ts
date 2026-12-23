import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import {
  SERVICE_CHANGED_EVENT,
  SERVICE_EVENTS,
  SERVICE_SETTINGS_EVENT,
  type ServiceChangedEvent,
  type ServiceEvent,
  type ServiceRecordType,
} from "./types";

// The Service app's realtime hint: SERVICE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<ServiceRecordType, Need> = {
  service_job: { service_job: ["read"] },
  service_unit: { service_unit: ["read"] },
  service_return: { service_return: ["read"] },
  service_contract: { service_contract: ["read"] },
  // A plan is part of its unit.
  service_plan: { service_unit: ["read"] },
};

void subscribeToEvent<ServiceChangedEvent>(
  SERVICE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "SERVICE_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needed,
    );
  },
);

// The named events reach the same screens even where a writer publishes no
// service.changed; a pair for one record within the window is one hint.
for (const name of Object.values(SERVICE_EVENTS)) {
  void subscribeToEvent<ServiceEvent>(name, async (data) => {
    const needed = data?.record && READ_PERMISSION[data.record.type];
    if (!needed || !data.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "SERVICE_CHANGED",
        recordType: data.record.type,
        recordId: data.record.id,
        projectId: data.projectId,
      },
      needed,
    );
  });
}

// Settings touch no single record.
void subscribeToEvent<{ workspaceId?: string }>(
  SERVICE_SETTINGS_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      { workspaceId: data.workspaceId, type: "SERVICE_CHANGED" },
      Object.values(READ_PERMISSION),
    );
  },
);
