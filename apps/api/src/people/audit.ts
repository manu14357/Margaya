import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import {
  MEMBER_SKILL_RECORD_TYPE,
  PEOPLE_RECORD_EVENTS,
  PERSON_RECORD_TYPE,
  SKILL_RECORD_TYPE,
} from "./types";

// The audit log of the People app: who changed whose profile, days away and
// skills. Names, days and which setting; never why somebody is away, a note
// or the value of a personal field. The events don't carry them either.

type Data = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** Only the named keys that are set. */
const pick = (data: Data, keys: readonly string[]) =>
  Object.fromEntries(
    keys.flatMap((key) =>
      data[key] === undefined ? [] : [[key, data[key]] as const],
    ),
  );

function audit(
  action: (typeof PEOPLE_RECORD_EVENTS)[keyof typeof PEOPLE_RECORD_EVENTS] &
    AuditAction,
  target: (data: Data) => { type: string; id: string | null; label: string },
  metadata: readonly string[] = [],
) {
  void subscribeToEvent<Data>(action, async (data) => {
    const workspaceId = text(data?.workspaceId);
    const userId = text(data?.userId);
    if (!workspaceId || !userId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: target(data),
        metadata: pick(data, metadata),
        actor: { userId },
      }),
    );
  });
}

const named =
  (type: string, idKey: string, nameKey: string) => (data: Data) => ({
    type,
    id: text(data[idKey]),
    label: text(data[nameKey]) ?? "",
  });
const person = named(PERSON_RECORD_TYPE, "personId", "name");
const heldSkill = (data: Data) => ({
  type: MEMBER_SKILL_RECORD_TYPE,
  id: text(data.memberSkillId),
  label: `${text(data.skillName) ?? ""}, ${text(data.personName) ?? ""}`,
});

const E = PEOPLE_RECORD_EVENTS;
audit(E.personUpdated, person);
audit(
  E.personImported,
  (data) => ({
    type: PERSON_RECORD_TYPE,
    id: null,
    label: text(data.about) ?? "",
  }),
  ["about", "created", "updated"],
);
audit(E.departmentChanged, named("department", "departmentId", "name"), [
  "change",
]);
audit(
  E.shiftChanged,
  (data) => ({
    type: data.workCenterId ? "work_center" : "shift",
    id: text(data.workCenterId) ?? text(data.shiftId),
    label: text(data.name) ?? "",
  }),
  ["change"],
);
audit(
  E.settingsChanged,
  (data) => ({ type: "workspace", id: text(data.workspaceId), label: "" }),
  ["changed"],
);
for (const action of [E.absenceCreated, E.absenceUpdated, E.absenceDeleted]) {
  audit(action, person, ["startsOn", "endsOn"]);
}
audit(E.skillChanged, named(SKILL_RECORD_TYPE, "skillId", "name"), ["change"]);
for (const action of [E.skillGranted, E.skillUpdated, E.skillRemoved]) {
  audit(action, heldSkill, ["level", "expiresOn"]);
}
audit(E.skillPassGranted, named(PERSON_RECORD_TYPE, "personId", "personName"), [
  "change",
  "operationId",
  "operationName",
  "workOrderId",
]);
