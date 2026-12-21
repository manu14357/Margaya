import { getAppRecordType } from "../app-record/registry";
import { recordAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";

// Signatures on the user socket: SIGNATURES_CHANGED with the record's type
// and id goes to the members who may read that record (and see its
// project); the settings hint goes to every member, since the signing step
// shows on their screens. Audit entries name the record and the meaning.

type Signed = {
  workspaceId: string;
  signatureId: string;
  kind: string;
  recordType: string;
  recordId: string;
  meaning: string;
  userId: string | null;
};

void subscribeToEvent<Signed>("signature.signed", async (data) => {
  if (!data?.workspaceId) return;
  const definition = getAppRecordType(data.recordType);
  const summary = definition
    ? (await definition.load(data.workspaceId, [data.recordId])).get(
        data.recordId,
      )
    : undefined;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "SIGNATURES_CHANGED",
      recordType: data.recordType,
      recordId: data.recordId,
      projectId: summary?.projectId ?? null,
    },
    definition?.permissions.read ?? {},
  );
  await recordAudit({
    workspaceId: data.workspaceId,
    action: "signature.signed",
    target: {
      type: data.recordType,
      id: data.recordId,
      label: summary?.number ?? null,
    },
    metadata: { kind: data.kind, meaning: data.meaning },
    actor: data.userId ? { userId: data.userId } : null,
  });
});

void subscribeToEvent<{
  workspaceId: string;
  userId: string;
  turnedOn: string[];
  turnedOff: string[];
}>("signature.settings_updated", async (data) => {
  if (!data?.workspaceId) return;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "SIGNATURE_SETTINGS_UPDATED",
      recordType: "signature_settings",
    },
    {},
  );
  await recordAudit({
    workspaceId: data.workspaceId,
    action: "signature.settings_changed",
    target: { type: "signature_settings" },
    metadata: { turnedOn: data.turnedOn, turnedOff: data.turnedOff },
    actor: { userId: data.userId },
  });
});
