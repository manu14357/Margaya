import { Link, useNavigate } from "@tanstack/react-router";
import { ClipboardX, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CalibrationImpact } from "@/fetchers/quality/analysis";
import { addLink, type GaugeDetail } from "@/fetchers/quality/quality";
import { useCalibrationImpact } from "@/hooks/queries/quality/use-analysis";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { IssueFormDialog } from "./issue-form-dialog";
import { useQualityLabels } from "./quality-labels";
import { QualityLoadError, shortDate } from "./quality-states";
import {
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

const SHOWN_FIRST = 10;

/**
 * What a failed calibration puts in doubt: every result measured with the
 * gauge since it last passed, and the offer to open an NCR for them. Gone
 * as soon as the gauge passes again.
 */
export function CalibrationImpactSection({
  workspaceId,
  gauge,
}: {
  workspaceId: string;
  gauge: GaugeDetail;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canReadInspectionPlans, canCreateQualityIssues } =
    useWorkspacePermission();
  const [all, setAll] = useState(false);
  const [opening, setOpening] = useState(false);
  const failed = gauge.records[0]?.result === "fail";
  const impact = useCalibrationImpact(
    workspaceId,
    gauge.registerItemId,
    failed && canReadInspectionPlans(),
  );
  if (!failed || !canReadInspectionPlans()) return null;
  if (impact.isError) {
    return <QualityLoadError onRetry={() => void impact.refetch()} />;
  }
  const data = impact.data;
  if (!data?.failedAt) return null;

  const { results } = data;
  const shown = all ? results : results.slice(0, SHOWN_FIRST);
  const failedOn = shortDate(data.failedAt, i18n.language);
  const period = data.since
    ? t("quality:calibrationImpact.since", {
        date: shortDate(data.since, i18n.language),
      })
    : t("quality:calibrationImpact.sinceEver");
  const records = [...new Set(results.map(({ number }) => number))];

  return (
    <QualitySection
      id="quality-impact-heading"
      title={t("quality:calibrationImpact.title")}
      badge={
        results.length > 0 ? (
          <span className="text-muted-foreground text-xs tabular-nums">
            {data.more ? `${results.length}+` : results.length}
          </span>
        ) : undefined
      }
      actions={
        results.length > 0 && canCreateQualityIssues() ? (
          <Button
            variant="outline"
            size="xs"
            className="gap-1"
            onClick={() => setOpening(true)}
          >
            <ClipboardX aria-hidden className="size-3" />
            {t("quality:calibrationImpact.openNcr")}
          </Button>
        ) : undefined
      }
    >
      <Alert variant="warning">
        <TriangleAlert aria-hidden />
        <AlertTitle>
          {t("quality:calibrationImpact.failedOn", { date: failedOn })}
        </AlertTitle>
        <AlertDescription>{period}</AlertDescription>
      </Alert>
      {results.length === 0 ? (
        <SectionEmpty>{t("quality:calibrationImpact.none")}</SectionEmpty>
      ) : (
        <SectionList>
          {shown.map((result, index) => (
            <ImpactRow
              // A lot can hold the same characteristic for many samples.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, ordered answer of the API
              key={`${result.recordId}-${index}`}
              workspaceId={workspaceId}
              result={result}
            />
          ))}
        </SectionList>
      )}
      {results.length > SHOWN_FIRST && (
        <Button
          variant="ghost"
          size="xs"
          className="w-fit"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? t("quality:calibrationImpact.showLess")
            : t("quality:calibrationImpact.showAll", {
                count: results.length,
              })}
        </Button>
      )}
      {data.more && (
        <p className="text-muted-foreground text-xs">
          {t("quality:calibrationImpact.more", { count: results.length })}
        </p>
      )}
      {opening && (
        <IssueFormDialog
          workspaceId={workspaceId}
          open
          onOpenChange={setOpening}
          defaults={{
            title: t("quality:calibrationImpact.ncrTitle", {
              gauge: `${gauge.number} ${gauge.name}`,
            }),
            description: t("quality:calibrationImpact.ncrDescription", {
              gauge: `${gauge.number} ${gauge.name}`,
              date: failedOn,
              count: results.length,
              records: records.slice(0, 20).join(", "),
            }),
          }}
          onCreated={async (issueId) => {
            // The NCR is open either way; the link is a convenience.
            await addLink(issueId, {
              targetType: "asset",
              registerItemId: gauge.registerItemId,
            }).catch(() => undefined);
            void navigate({
              to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
              params: { workspaceId, issueId },
            });
          }}
        />
      )}
    </QualitySection>
  );
}

function ImpactRow({
  workspaceId,
  result,
}: {
  workspaceId: string;
  result: CalibrationImpact["results"][number];
}) {
  const { i18n } = useTranslation();
  const labels = useQualityLabels();
  const link =
    "min-w-0 truncate rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <li className="flex flex-col gap-1 px-3 py-2 text-[13px] sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 items-center gap-2 sm:flex-1">
        {result.kind === "lot" ? (
          <Link
            to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
            params={{ workspaceId, lotId: result.recordId }}
            className={`${link} shrink-0 font-mono text-xs`}
          >
            {result.number}
          </Link>
        ) : result.projectId ? (
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: result.projectId,
              taskId: result.recordId,
            }}
            className={link}
          >
            {result.number}
          </Link>
        ) : (
          <span className="min-w-0 truncate">{result.number}</span>
        )}
        {result.subject && (
          <span className="min-w-0 truncate text-muted-foreground">
            {result.subject}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <MetaLine
          parts={[
            result.characteristic,
            result.value,
            shortDate(result.recordedAt, i18n.language),
          ]}
        />
        {result.result && (
          <Badge variant={result.result === "pass" ? "success" : "error"}>
            {labels.calibrationResult[result.result]}
          </Badge>
        )}
      </div>
    </li>
  );
}
