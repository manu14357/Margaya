import { Link } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ControlPlan } from "@/fetchers/quality/inspection";
import { useControlPlan } from "@/hooks/queries/quality/use-inspection";
import { HttpError } from "@/lib/http-error";
import {
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
} from "../quality-states";
import { MetaLine, QualitySection } from "../quality-ui";
import { useInspectionLabels } from "./inspection-labels";
import { CharacteristicTable } from "./plan-page";

/**
 * An item's control plan: every active inspection plan of the item, from
 * goods-in through its operations to the final check. Read-only; each plan
 * is changed on its own page.
 */
export default function ControlPlanPage({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <ControlPlanContent workspaceId={workspaceId} itemId={itemId} />
    </AppGate>
  );
}

function ControlPlanContent({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const control = useControlPlan(workspaceId, itemId);
  const back = (
    <TopBarBack
      label={t("quality:controlPlan.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab: "inspections" }}
        />
      }
    />
  );
  const status = control.error instanceof HttpError ? control.error.status : 0;
  const data = control.data;
  return (
    <>
      <PageTitle
        title={
          data
            ? `${t("quality:controlPlan.title")} · ${data.item.number}`
            : t("quality:controlPlan.title")
        }
      />
      <WorkspaceLayout title={t("quality:controlPlan.title")} back={back}>
        {data ? (
          <ControlPlanView workspaceId={workspaceId} control={data} />
        ) : control.isPending ? (
          <RecordPageSkeleton />
        ) : status === 404 || status === 403 ? (
          <QualityEmpty
            icon={<ListChecks aria-hidden />}
            title={
              status === 404
                ? t("quality:controlPlan.notFoundTitle")
                : t("quality:noAccess.title")
            }
            description={
              status === 404
                ? t("quality:controlPlan.notFoundDescription")
                : t("quality:noAccess.description")
            }
          />
        ) : (
          <QualityLoadError onRetry={() => void control.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function ControlPlanView({
  workspaceId,
  control,
}: {
  workspaceId: string;
  control: ControlPlan;
}) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  const { item, stages } = control;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      <header className="min-w-0 space-y-1.5">
        <span className="font-mono text-muted-foreground text-xs">
          {item.number}
          {item.revision ? ` · ${item.revision}` : ""}
        </span>
        <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
          <Link
            to="/dashboard/workspace/$workspaceId/items/item/$itemId"
            params={{ workspaceId, itemId: item.id }}
            className="hover:underline"
          >
            {item.name}
          </Link>
        </h1>
        <p className="text-muted-foreground text-sm">
          {t("quality:controlPlan.description")}
        </p>
      </header>

      {stages.length === 0 ? (
        <QualityEmpty
          icon={<ListChecks aria-hidden />}
          title={t("quality:controlPlan.emptyTitle")}
          description={t("quality:controlPlan.emptyDescription")}
        />
      ) : (
        stages.map((stage) => (
          <QualitySection
            key={stage.plan.id}
            id={`control-${stage.plan.id}`}
            title={labels.usage[stage.stage]}
            badge={
              <Badge variant="outline">{stage.characteristics.length}</Badge>
            }
          >
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Link
                  to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
                  params={{ workspaceId, planId: stage.plan.id }}
                  className="break-words font-medium text-primary text-sm hover:underline"
                >
                  {stage.plan.number} · {stage.plan.name}
                </Link>
                <MetaLine
                  parts={[
                    t("quality:plans.revisionShort", {
                      revision: stage.plan.revision,
                    }),
                    stage.plan.operation?.name,
                    stage.plan.supplier?.name,
                    labels.samplingRule[stage.plan.samplingRule],
                  ]}
                />
              </div>
              {stage.characteristics.length === 0 ? (
                <p className="rounded-md border border-dashed px-3 py-4 text-center text-muted-foreground text-sm">
                  {t("quality:controlPlan.noCharacteristics")}
                </p>
              ) : (
                <CharacteristicTable
                  workspaceId={workspaceId}
                  rows={stage.characteristics}
                />
              )}
            </div>
          </QualitySection>
        ))
      )}
    </div>
  );
}
