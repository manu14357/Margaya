import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { PRICING_RULE_EVENTS } from "./pricing";

// Pricing rules on the user socket: people who may read them refetch the
// list. The audit log keeps who changed which rule. Hints and entries name
// the rule (id, name and the fields changed), never a price or percent.

type PricingRuleEventData = {
  workspaceId?: string;
  pricingRuleId?: string;
  name?: string;
  userId?: string | null;
  changed?: string[];
};

for (const eventName of Object.values(PRICING_RULE_EVENTS)) {
  subscribeToEvent<PricingRuleEventData>(eventName, async (data) => {
    const { workspaceId, pricingRuleId } = data ?? {};
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "PRICING_RULES_UPDATED",
        recordType: "pricing_rule",
        recordId: pricingRuleId ?? null,
      },
      { pricing_rule: ["read"] },
    );
    if (!pricingRuleId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action: eventName as AuditAction,
        target: {
          type: "pricing_rule",
          id: pricingRuleId,
          label: data.name ?? null,
        },
        metadata: data.changed ? { changed: data.changed } : {},
        actor: { userId: data.userId ?? null },
      }),
    );
  });
}
