import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { CONTRACTOR_EVENTS, CONTRACTOR_RECORD_TYPE } from "./types";

// The audit log of contractors: who added, changed or removed one and which
// skill. Which fields changed, never their values (an email or a phone).
// Putting one on an order or job is ordinary work, not audited.

type Data = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : null);

for (const [action, keys] of [
  [CONTRACTOR_EVENTS.created, []],
  [CONTRACTOR_EVENTS.updated, ["changed"]],
  [CONTRACTOR_EVENTS.deleted, []],
  [CONTRACTOR_EVENTS.skillChanged, ["skillId", "skillName", "change"]],
] as const) {
  void subscribeToEvent<Data>(action, async (data) => {
    const workspaceId = text(data?.workspaceId);
    const userId = text(data?.userId);
    if (!workspaceId || !userId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: {
          type: CONTRACTOR_RECORD_TYPE,
          id: text(data.contractorId),
          label: text(data.name) ?? "",
        },
        metadata: Object.fromEntries(
          keys.flatMap((key) =>
            data[key] === undefined ? [] : [[key, data[key]] as const],
          ),
        ),
        actor: { userId },
      }),
    );
  });
}
