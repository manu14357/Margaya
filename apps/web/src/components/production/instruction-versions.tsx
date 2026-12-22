import { FilePlus2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type {
  Instruction,
  InstructionComparison,
} from "@/fetchers/production/instructions";
import { useInstructionComparison } from "@/hooks/queries/production/use-instructions";
import { formatDateMedium } from "@/lib/format";
import { InstructionStatusBadge, useInstructionLabels } from "./instruction-ui";

/** Every version, and what differs between two of them. */
export function InstructionVersions({
  workspaceId,
  instruction,
  canManage,
  onOpen,
  onStartFrom,
}: {
  workspaceId: string;
  instruction: Instruction;
  canManage: boolean;
  onOpen: (versionId: string) => void;
  /** Null while a draft exists or the person may not write. */
  onStartFrom: ((versionId: string) => void) | null;
}) {
  const { t, i18n } = useTranslation();
  const labels = useInstructionLabels();
  const versions = instruction.versions.filter(
    (version) => canManage || version.status !== "draft",
  );
  const day = (value: string) => formatDateMedium(value, i18n.language);
  const startFrom = t("production:instructions.versions.startFrom");
  return (
    <div className="flex flex-col gap-6">
      <RecordSection
        id="instruction-versions"
        title={t("production:instructions.versions.title")}
      >
        {versions.length === 0 ? (
          <SectionEmpty>
            {t("production:instructions.steps.empty")}
          </SectionEmpty>
        ) : (
          <SectionList>
            {versions.map((version) => (
              <li
                key={version.id}
                className="flex min-w-0 items-center gap-1 pe-2 hover:bg-accent/40"
              >
                <button
                  type="button"
                  aria-label={t("production:instructions.versions.open", {
                    version: version.version,
                  })}
                  onClick={() => onOpen(version.id)}
                  className="flex min-h-12 min-w-0 flex-1 flex-col items-start gap-1 px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[13px]">
                      {t("production:instructions.runs.version", {
                        version: version.version,
                      })}
                    </span>
                    <InstructionStatusBadge
                      status={version.status}
                      label={labels.version[version.status]}
                    />
                  </span>
                  <MetaLine
                    parts={[
                      version.publishedAt
                        ? version.publishedBy
                          ? t("production:instructions.versions.publishedBy", {
                              name: version.publishedBy,
                              date: day(version.publishedAt),
                            })
                          : t("production:instructions.versions.publishedOn", {
                              date: day(version.publishedAt),
                            })
                        : t("production:instructions.versions.changedOn", {
                            date: day(version.updatedAt),
                          }),
                      t("production:instructions.stepCount", {
                        count: version.stepCount,
                      }),
                    ]}
                  />
                  {version.note && (
                    <span className="whitespace-pre-line break-words text-sm">
                      {version.note}
                    </span>
                  )}
                </button>
                {onStartFrom && version.status !== "draft" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={startFrom}
                    title={startFrom}
                    onClick={() => onStartFrom(version.id)}
                  >
                    <FilePlus2 aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </SectionList>
        )}
      </RecordSection>
      {versions.length > 1 && (
        <CompareSection
          // A new version starts the choice afresh.
          key={versions.length}
          workspaceId={workspaceId}
          instructionId={instruction.id}
          versions={versions}
        />
      )}
    </div>
  );
}

function CompareSection({
  workspaceId,
  instructionId,
  versions,
}: {
  workspaceId: string;
  instructionId: string;
  versions: Instruction["versions"];
}) {
  const { t } = useTranslation();
  const labels = useInstructionLabels();
  const ordered = [...versions].sort((a, b) => b.version - a.version);
  const [to, setTo] = useState(ordered[0]?.id ?? "");
  const [from, setFrom] = useState(ordered[1]?.id ?? "");
  const same = from === to;
  const comparison = useInstructionComparison(
    { workspaceId, instructionId },
    same ? null : { from, to },
  );
  const options = ordered.map((version) => ({
    value: version.id,
    label: t("production:instructions.versionStatus", {
      version: version.version,
      status: labels.version[version.status],
    }),
  }));
  const changes = (comparison.data?.changes ?? []).filter(
    ({ change }) => change !== "same",
  );
  return (
    <RecordSection
      id="instruction-compare"
      title={t("production:instructions.versions.compareTitle")}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Label htmlFor="compare-from" className="text-muted-foreground">
            {t("production:instructions.versions.from")}
          </Label>
          <OptionSelect
            id="compare-from"
            size="sm"
            className="w-auto min-w-40"
            value={from}
            options={options}
            onChange={(next) => next && setFrom(next)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="compare-to" className="text-muted-foreground">
            {t("production:instructions.versions.to")}
          </Label>
          <OptionSelect
            id="compare-to"
            size="sm"
            className="w-auto min-w-40"
            value={to}
            options={options}
            onChange={(next) => next && setTo(next)}
          />
        </div>
      </div>
      {same || (comparison.data && changes.length === 0) ? (
        <SectionEmpty>
          {t("production:instructions.versions.noChanges")}
        </SectionEmpty>
      ) : comparison.isError ? (
        <LoadError onRetry={() => void comparison.refetch()} />
      ) : !comparison.data ? (
        <RowsSkeleton rows={3} />
      ) : (
        <SectionList>
          {changes.map((change) => (
            <ChangeRow
              key={`${change.from?.id ?? ""}:${change.to?.id ?? ""}`}
              change={change}
            />
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

const CHANGE_VARIANT = {
  added: "success",
  removed: "error",
  changed: "info",
  moved: "outline",
} as const;

function ChangeRow({
  change,
}: {
  change: InstructionComparison["changes"][number];
}) {
  const { t } = useTranslation();
  const kind = change.change;
  const words = {
    added: t("production:instructions.versions.change.added"),
    removed: t("production:instructions.versions.change.removed"),
    changed: t("production:instructions.versions.change.changed"),
    moved: t("production:instructions.versions.change.moved"),
  };
  const fields = {
    title: t("production:instructions.versions.fields.title"),
    content: t("production:instructions.versions.fields.content"),
    media: t("production:instructions.versions.fields.media"),
    video: t("production:instructions.versions.fields.video"),
    check: t("production:instructions.versions.fields.check"),
    required: t("production:instructions.versions.fields.required"),
    model: t("production:instructions.versions.fields.model"),
  };
  if (kind === "same") return null;
  const step = change.to ?? change.from;
  const renamed =
    change.from && change.to && change.from.title !== change.to.title;
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <Badge variant={CHANGE_VARIANT[kind]} size="sm" className="shrink-0">
          {words[kind]}
        </Badge>
        <span className="min-w-0 break-words text-[13px]">
          {step && `${step.place}. ${step.title}`}
          {renamed && (
            <span className="text-muted-foreground">
              {" "}
              <s>{change.from?.title}</s>
            </span>
          )}
        </span>
      </span>
      <MetaLine
        parts={[
          ...change.fields.map((field) => fields[field]),
          change.from &&
            change.to &&
            change.from.place !== change.to.place &&
            t("production:instructions.versions.place", {
              from: change.from.place,
              to: change.to.place,
            }),
        ]}
      />
    </li>
  );
}
