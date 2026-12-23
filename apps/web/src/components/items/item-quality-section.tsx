import { Link } from "@tanstack/react-router";
import { ClipboardCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ListRowLink,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { useInspectionLabels } from "@/components/quality/inspection/inspection-labels";
import { useQualityLabels } from "@/components/quality/quality-labels";
import { Skeleton } from "@/components/ui/skeleton";
import { useInspectionPlans } from "@/hooks/queries/quality/use-inspection";
import { useIssues } from "@/hooks/queries/quality/use-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

const SHOWN = 5;

/**
 * "Quality" on an item's page, read only: its control plan, its inspection
 * plans and the NCRs still open on it. Each part only with its read right;
 * nothing while Quality is off, or when there is nothing to show and nothing
 * the person may open.
 */
export function ItemQualitySection({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const {
    canReadInspectionPlans,
    canReadQualityIssues,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const on = isEnabled("quality") && !isCheckingPermissions;
  const mayPlans = on && canReadInspectionPlans();
  const mayIssues = on && canReadQualityIssues();
  const labels = useInspectionLabels();
  const quality = useQualityLabels();
  const plans = useInspectionPlans(workspaceId, { itemId }, mayPlans);
  const issues = useIssues(
    workspaceId,
    { itemId, status: "open", limit: String(SHOWN) } as Parameters<
      typeof useIssues
    >[1],
    mayIssues,
  );
  if (!mayPlans && !mayIssues) return null;
  const planRows = plans.data?.plans ?? [];
  const issueRows = issues.data?.issues ?? [];
  const pending =
    (mayPlans && plans.isPending) || (mayIssues && issues.isPending);

  return (
    <RecordSection
      id={`item-quality-${itemId}`}
      title={t("items:quality.title")}
      actions={
        mayPlans && (
          <Link
            to="/dashboard/workspace/$workspaceId/quality/control-plans/$itemId"
            params={{ workspaceId, itemId }}
            className={`${TEXT_LINK} inline-flex items-center gap-1 text-xs`}
          >
            <ClipboardCheck aria-hidden className="size-3.5" />
            {t("items:quality.controlPlan")}
          </Link>
        )
      }
    >
      {pending ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {mayPlans && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className="font-medium text-muted-foreground text-xs">
                {t("items:quality.plans")}
              </h4>
              {planRows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("items:quality.noPlans")}
                </p>
              ) : (
                <SectionList>
                  {planRows.map((plan) => (
                    <li key={plan.id}>
                      <ListRowLink
                        link={
                          <Link
                            to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
                            params={{ workspaceId, planId: plan.id }}
                          />
                        }
                        number={plan.number}
                        title={plan.name}
                        meta={[
                          labels.usage[plan.usage],
                          t("items:quality.planRevision", {
                            revision: plan.revision,
                          }),
                          labels.planStatus[plan.status],
                        ].join(" · ")}
                      />
                    </li>
                  ))}
                </SectionList>
              )}
            </div>
          )}
          {mayIssues && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className="font-medium text-muted-foreground text-xs">
                {t("items:quality.openIssues")}
              </h4>
              {issueRows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("items:quality.noIssues")}
                </p>
              ) : (
                <SectionList>
                  {issueRows.map((issue) => (
                    <li key={issue.id}>
                      <ListRowLink
                        link={
                          <Link
                            to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
                            params={{ workspaceId, issueId: issue.id }}
                          />
                        }
                        number={issue.number}
                        title={issue.task.title}
                        meta={[
                          quality.severity[issue.severity],
                          issue.task.status,
                        ].join(" · ")}
                      />
                    </li>
                  ))}
                </SectionList>
              )}
              {issues.data?.nextCursor && (
                <p className="text-muted-foreground text-xs">
                  {t("items:quality.moreIssues")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </RecordSection>
  );
}
