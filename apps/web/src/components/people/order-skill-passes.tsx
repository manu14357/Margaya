import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { RecordSection } from "@/components/maintenance/maintenance-common";
import { getOperationSkills } from "@/fetchers/people/skills";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { skillKeys } from "@/hooks/queries/people/use-skills";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { OperationSkillPanel } from "./operation-skills";

/**
 * "Skills" on the work order page: the open operations that need a skill,
 * each with the supervisor's pass, so a pass is given before the operator
 * stands at the machine. Only for people with skill:update, and only when an
 * operation needs a skill. It reads what the floor reads (one cache).
 */
export function OrderSkillPasses({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: Pick<WorkOrder, "operations">;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadSkills, canUpdateSkills } = useWorkspacePermission();
  const shown = isEnabled("people") && canReadSkills() && canUpdateSkills();
  const open = order.operations.filter(
    (operation) =>
      operation.status !== "done" && operation.status !== "cancelled",
  );
  const needs = useQueries({
    queries: open.map((operation) => ({
      queryKey: [...skillKeys.all(workspaceId), "operation", operation.id],
      queryFn: () => getOperationSkills(workspaceId, operation.id),
      enabled: shown,
    })),
  });
  if (!shown) return null;
  const asking = open.filter(
    (_, index) => (needs[index]?.data?.needs.length ?? 0) > 0,
  );
  if (asking.length === 0) return null;
  return (
    <RecordSection
      id="order-skill-passes-heading"
      title={t("people:skills.order.title")}
    >
      <p className="mb-3 text-muted-foreground text-sm">
        {t("people:skills.order.hint")}
      </p>
      <ul className="flex min-w-0 flex-col gap-3">
        {asking.map((operation) => (
          <li key={operation.id} className="flex min-w-0 flex-col gap-1.5">
            <span className="min-w-0 truncate font-medium text-sm">
              {operation.name}
            </span>
            <OperationSkillPanel
              workspaceId={workspaceId}
              operationId={operation.id}
            />
          </li>
        ))}
      </ul>
    </RecordSection>
  );
}
