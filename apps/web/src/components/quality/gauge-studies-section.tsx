import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  GaugeStudySummary,
  GaugeStudyVerdict,
} from "@/fetchers/quality/gauge-studies";
import { useGaugeStudies } from "@/hooks/queries/quality/use-gauge-studies";
import { formatNumber } from "@/lib/format";
import { GaugeStudySetupDialog, METHOD_KEYS } from "./gauge-study-setup-dialog";
import { QualityRowsSkeleton, shortDate } from "./quality-states";
import {
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

// The gauge page's list of gauge R&R studies, newest first.

const VERDICT_KEYS: Record<GaugeStudyVerdict, string> = {
  acceptable: "quality:msa.verdict.acceptable",
  marginal: "quality:msa.verdict.marginal",
  unacceptable: "quality:msa.verdict.unacceptable",
};
const VERDICT_VARIANT = {
  acceptable: "success",
  marginal: "warning",
  unacceptable: "error",
} as const;

export function VerdictBadge({ verdict }: { verdict: GaugeStudyVerdict }) {
  const { t } = useTranslation();
  return (
    <Badge variant={VERDICT_VARIANT[verdict]}>{t(VERDICT_KEYS[verdict])}</Badge>
  );
}

export const percentText = (value: number) =>
  `${formatNumber(value, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`;

export function GaugeStudiesSection({
  workspaceId,
  registerItemId,
  canEdit,
}: {
  workspaceId: string;
  registerItemId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const studies = useGaugeStudies(workspaceId, registerItemId);
  const [adding, setAdding] = useState(false);
  const list = studies.data?.studies ?? [];

  return (
    <QualitySection
      id="quality-gauge-studies-heading"
      title={t("quality:msa.title")}
      badge={
        list.length > 0 ? (
          <span className="text-muted-foreground text-xs tabular-nums">
            {list.length}
          </span>
        ) : undefined
      }
      actions={
        canEdit ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:msa.newStudy")}
          </Button>
        ) : undefined
      }
    >
      {studies.isPending ? (
        <QualityRowsSkeleton rows={2} />
      ) : studies.isError ? (
        <p className="text-destructive-foreground text-sm">
          {t("quality:msa.loadError")}{" "}
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={() => void studies.refetch()}
          >
            {t("quality:msa.retry")}
          </button>
        </p>
      ) : list.length === 0 ? (
        <SectionEmpty>{t("quality:msa.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {list.map((study) => (
            <StudyRow key={study.id} workspaceId={workspaceId} study={study} />
          ))}
        </SectionList>
      )}
      <GaugeStudySetupDialog
        workspaceId={workspaceId}
        registerItemId={registerItemId}
        study={null}
        open={adding}
        onOpenChange={setAdding}
        onSaved={(study) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId/studies/$studyId",
            params: {
              workspaceId,
              gaugeId: registerItemId,
              studyId: study.id,
            },
          })
        }
      />
    </QualitySection>
  );
}

function StudyRow({
  workspaceId,
  study,
}: {
  workspaceId: string;
  study: GaugeStudySummary;
}) {
  const { t, i18n } = useTranslation();
  const complete = study.filled === study.total;
  return (
    <li>
      <Link
        to="/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId/studies/$studyId"
        params={{
          workspaceId,
          gaugeId: study.registerItemId,
          studyId: study.id,
        }}
        className="flex min-w-0 items-center gap-3 px-3 py-2.5 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-medium text-[13px]">
              {study.name}
            </span>
            {study.verdict && <VerdictBadge verdict={study.verdict} />}
          </span>
          <MetaLine
            parts={[
              shortDate(`${study.studiedOn}T00:00:00`, i18n.language),
              t(METHOD_KEYS[study.method].label),
              t("quality:msa.sizeValue", {
                operators: study.operators.length,
                parts: study.partCount,
                trials: study.trialCount,
              }),
              complete
                ? study.grrPercent !== null
                  ? `${t("quality:msa.grr")} ${percentText(study.grrPercent)}`
                  : null
                : t("quality:msa.filled", {
                    filled: study.filled,
                    total: study.total,
                  }),
              complete && study.ndc !== null
                ? `${t("quality:msa.ndc")} ${study.ndc}`
                : null,
            ]}
          />
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  );
}
