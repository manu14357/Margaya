import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { TOOL_EVENTS, TOOL_RECORD_TYPE } from "./types";

// The audit log of the tool crib: tools added, changed (field names only),
// marked lost, retired or back in use, deleted, their life count reset, and
// allowed past their life limit (the reason stays in the tool's life log).
// Hand-outs stay in the tool's own history: daily work, not administration.

type Data = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : null);

const AUDITED: Record<string, readonly string[]> = {
  [TOOL_EVENTS.created]: [],
  [TOOL_EVENTS.updated]: ["changed"],
  [TOOL_EVENTS.statusChanged]: ["from", "to"],
  [TOOL_EVENTS.deleted]: [],
  [TOOL_EVENTS.lifeReset]: ["usedBefore"],
  [TOOL_EVENTS.lifeOverridden]: ["used", "limit"],
};

for (const [action, keys] of Object.entries(AUDITED)) {
  void subscribeToEvent<Data>(action, async (data) => {
    const workspaceId = text(data?.workspaceId);
    const userId = text(data?.userId);
    const toolId = text(data?.toolId);
    if (!workspaceId || !userId || !toolId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action: action as AuditAction,
        target: {
          type: TOOL_RECORD_TYPE,
          id: toolId,
          label: text(data.number),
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
