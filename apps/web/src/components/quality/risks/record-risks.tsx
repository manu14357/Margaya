import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { RiskListQuery } from "@/fetchers/quality/risks";
import { useFmeas, useRisks } from "@/hooks/queries/quality/use-risks";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { QualityLoadError, QualityRowsSkeleton } from "../quality-states";
import { QualitySection, SectionEmpty, SectionList } from "../quality-ui";
import { RiskBandChip } from "./risk-ui";
import { NewRiskDialog, type NewRiskTarget } from "./risks-tab";

export type RiskRecord =
  | { type: "item"; id: string }
  | { type: "supplier"; id: string }
  | { type: "work_center"; id: string };

/** The list filter and the new risk's target for a record. */
export function riskFilterOf(record: RiskRecord): {
  query: RiskListQuery;
  target: NewRiskTarget;
} {
  switch (record.type) {
    case "item":
      return {
        query: { status: "active", itemId: record.id },
        target: { targetType: "item", itemId: record.id },
      };
    case "supplier":
      return {
        query: { status: "active", supplierId: record.id },
        target: { targetType: "supplier", supplierId: record.id },
      };
    case "work_center":
      return {
        query: { status: "active", workCenterId: record.id },
        target: { targetType: "work_center", workCenterId: record.id },
      };
  }
}

/**
 * The open risks about an item, supplier or work center on its own page,
 * highest score first, and an item's FMEAs, with "Add risk" filled from the
 * record. Nothing shows while Quality is off or the caller can't read risks.
 */
export function RecordRisks({
  workspaceId,
  record,
}: {
  workspaceId: string;
  record: RiskRecord;
}) {
  const { t } = useTranslation();
  const qualityOn = useWorkspaceApps(workspaceId).isEnabled("quality");
  const { canReadRisks, canCreateRisks, isCheckingPermissions } =
    useWorkspacePermission();
  const shown = qualityOn && !isCheckingPermissions && canReadRisks();
  const { query, target } = riskFilterOf(record);
  const risks = useRisks(workspaceId, query, shown);
  const fmeas = useFmeas(
    workspaceId,
    { itemId: record.id },
    shown && record.type === "item",
  );
  const [adding, setAdding] = useState(false);
  if (!shown) return null;
  const rows = [...(risks.data?.risks ?? [])].sort((a, b) => b.score - a.score);
  const analyses = record.type === "item" ? (fmeas.data?.fmeas ?? []) : [];

  return (
    <QualitySection
      id={`record-risks-${record.id}`}
      title={t("quality:recordRisks.title")}
      actions={
        canCreateRisks() ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:recordRisks.add")}
          </Button>
        ) : undefined
      }
    >
      {risks.isPending ? (
        <QualityRowsSkeleton rows={1} />
      ) : risks.isError ? (
        <QualityLoadError onRetry={() => void risks.refetch()} />
      ) : rows.length === 0 && analyses.length === 0 ? (
        <SectionEmpty>{t("quality:recordRisks.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((risk) => (
            <li
              key={risk.id}
              className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/quality/risks/$riskId"
                params={{ workspaceId, riskId: risk.id }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {risk.number}
              </Link>
              <span className="min-w-0 flex-1 break-words text-[13px]">
                {risk.title}
              </span>
              {risk.overdue && (
                <span className="font-medium text-warning-foreground text-xs">
                  {t("quality:recordRisks.reviewOverdue")}
                </span>
              )}
              <RiskBandChip
                band={risk.band}
                score={risk.score}
                kind={risk.kind}
              />
            </li>
          ))}
          {analyses.map((fmea) => (
            <li
              key={fmea.id}
              className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/quality/fmea/$fmeaId"
                params={{ workspaceId, fmeaId: fmea.id }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {fmea.number}
              </Link>
              <span className="min-w-0 flex-1 break-words text-[13px]">
                {fmea.title}
              </span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {fmea.topRpn === null
                  ? t("quality:recordRisks.fmeaEmpty")
                  : t("quality:recordRisks.topRpn", { rpn: fmea.topRpn })}
              </span>
            </li>
          ))}
        </SectionList>
      )}
      <NewRiskDialog
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={setAdding}
        target={target}
      />
    </QualitySection>
  );
}
