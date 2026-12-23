import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { useOpportunity } from "@/hooks/queries/sales/use-pipeline";
import { useSalesSettings } from "@/hooks/queries/sales/use-sales-setup";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { SalesMoney } from "./money";
import {
  CloseDay,
  dealQuoteLinks,
  OpportunityMenu,
  OpportunityOutcomeBadge,
} from "./pipeline-ui";

/**
 * The task sidebar's "Opportunity": what a task of the pipeline project may
 * bring in. Nothing while Sales is off or the task is in another project, so
 * other tasks make no request of their own.
 */
export default function TaskOpportunity({
  task,
  layout,
  workspaceId,
  projectId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadSalesQuotes } = useWorkspacePermission();
  const readable = isEnabled("sales") && canReadSalesQuotes();
  const settings = useSalesSettings(workspaceId, readable);
  const inPipeline = readable && settings.data?.pipelineProjectId === projectId;
  const { data: deal, isError } = useOpportunity(
    workspaceId,
    task.id,
    inPipeline,
  );
  if (!inPipeline) return null;
  if (isError && !deal) {
    // A request that still waits in Intake is no opportunity yet.
    return layout === "stack" ? (
      <span className="px-1.5 text-muted-foreground text-xs">
        {t("sales:pipeline.task.notYet")}
      </span>
    ) : null;
  }
  if (!deal) return null;
  return (
    <div className="flex min-w-0 items-start gap-1 px-1.5 text-sm">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <OpportunityOutcomeBadge outcome={deal.outcome} />
          {(deal.valueHidden || deal.value !== null) && (
            <SalesMoney value={deal.value} currency={deal.currency ?? ""} />
          )}
        </div>
        {deal.customer && (
          <CustomerLink
            workspaceId={workspaceId}
            customerId={deal.customer.id}
            name={deal.customer.name}
            app="sales"
            className="block break-words"
          />
        )}
        <MetaLine
          parts={[
            deal.expectedCloseOn && deal.outcome === "open" ? (
              <CloseDay key="close" deal={deal} />
            ) : null,
            deal.lostReason?.name,
            ...dealQuoteLinks(workspaceId, deal),
          ]}
        />
      </div>
      <OpportunityMenu workspaceId={workspaceId} deal={deal} />
    </div>
  );
}
