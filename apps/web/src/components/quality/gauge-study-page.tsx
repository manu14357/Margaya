import { Link, useNavigate } from "@tanstack/react-router";
import { Ellipsis, Gauge, Pencil, Save, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { CollapsibleProperties } from "@/components/record-page/collapsible-properties";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { GaugeStudy } from "@/fetchers/quality/gauge-studies";
import {
  useDeleteGaugeStudy,
  useUpdateGaugeStudy,
} from "@/hooks/mutations/quality/use-gauge-study-mutations";
import { useGaugeStudy } from "@/hooks/queries/quality/use-gauge-studies";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatNumber } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { VerdictBadge } from "./gauge-studies-section";
import { GaugeStudyResultsView } from "./gauge-study-results";
import { GaugeStudySetupDialog, METHOD_KEYS } from "./gauge-study-setup-dialog";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
  shortDate,
} from "./quality-states";
import {
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SectionEmpty,
} from "./quality-ui";

// One gauge R&R study: its readings, entered operator by operator, and the
// results once every reading is in.

export default function GaugeStudyPage({
  workspaceId,
  gaugeId,
  studyId,
}: {
  workspaceId: string;
  gaugeId: string;
  studyId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <StudyContent
        workspaceId={workspaceId}
        gaugeId={gaugeId}
        studyId={studyId}
      />
    </AppGate>
  );
}

function StudyContent({
  workspaceId,
  gaugeId,
  studyId,
}: {
  workspaceId: string;
  gaugeId: string;
  studyId: string;
}) {
  const { t } = useTranslation();
  const study = useGaugeStudy(workspaceId, gaugeId, studyId);
  const back = (
    <TopBarBack
      label={t("quality:msa.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId"
          params={{ workspaceId, gaugeId }}
        />
      }
    />
  );
  const status = study.error instanceof HttpError ? study.error.status : 0;
  if (study.data && status !== 404) {
    return (
      <StudyView
        workspaceId={workspaceId}
        gaugeId={gaugeId}
        study={study.data}
        back={back}
      />
    );
  }
  return (
    <>
      <PageTitle title={t("quality:msa.title")} />
      <WorkspaceLayout title={t("quality:msa.title")} back={back}>
        {study.isPending ? (
          <RecordPageSkeleton />
        ) : status === 404 ? (
          <QualityEmpty
            icon={<Gauge aria-hidden />}
            title={t("quality:msa.missingTitle")}
            description={t("quality:msa.missingDescription")}
          />
        ) : (
          <QualityLoadError onRetry={() => void study.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

/** Readings as typed: a cell may be empty or half typed. */
type Draft = string[][][];

const toDraft = (study: GaugeStudy): Draft =>
  study.readings.map((operator) =>
    operator.map((part) =>
      part.map((value) => (value === null ? "" : String(value))),
    ),
  );

function StudyView({
  workspaceId,
  gaugeId,
  study,
  back,
}: {
  workspaceId: string;
  gaugeId: string;
  study: GaugeStudy;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateGauges, isCheckingPermissions } = useWorkspacePermission();
  const canEdit = !isCheckingPermissions && canUpdateGauges();
  const update = useUpdateGaugeStudy(workspaceId, gaugeId, study.id);
  const remove = useDeleteGaugeStudy(workspaceId, gaugeId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [operator, setOperator] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => toDraft(study));
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A save, a setup change or someone else's change: take the new readings
  // unless half-typed ones are waiting here.
  const [seen, setSeen] = useState(study.updatedAt);
  if (study.updatedAt !== seen) {
    setSeen(study.updatedAt);
    if (!dirty) setDraft(toDraft(study));
    if (operator >= study.operators.length) setOperator(0);
  }

  const parsed = draft.map((o) =>
    o.map((p) =>
      p.map((cell) => {
        const text = cell.trim().replace(",", ".");
        if (text === "") return null;
        const value = Number(text);
        return Number.isFinite(value) ? value : Number.NaN;
      }),
    ),
  );
  const invalid = parsed.some((o) =>
    o.some((p) => p.some((value) => value !== null && Number.isNaN(value))),
  );
  const filled = parsed.flat(2).filter((value) => value !== null).length;

  const setCell = (o: number, p: number, r: number, value: string) => {
    setDraft((current) =>
      current.map((op, oi) =>
        oi !== o
          ? op
          : op.map((part, pi) =>
              pi !== p
                ? part
                : part.map((cell, ri) => (ri === r ? value : cell)),
            ),
      ),
    );
    setDirty(true);
    setSaveError(null);
  };

  const save = async () => {
    if (invalid) return;
    try {
      const saved = await update.mutateAsync({ readings: parsed });
      setDirty(false);
      setDraft(toDraft(saved));
      toast.success(t("quality:msa.readingsSaved"));
    } catch (caught) {
      setSaveError(errorText(caught, t("quality:msa.saveError")));
    }
  };

  const onDelete = () =>
    remove.mutate(study.id, {
      onSuccess: () => {
        toast.success(t("quality:msa.deleted"));
        setDeleting(false);
        void navigate({
          to: "/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId",
          params: { workspaceId, gaugeId },
        });
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("quality:msa.deleteError"))),
    });

  // Enter moves down the trial's column, then on to the next trial;
  // Ctrl+Enter saves.
  const onKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    p: number,
    r: number,
  ) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      if (canEdit && dirty) void save();
      return;
    }
    const step = event.shiftKey ? -1 : 1;
    let nextPart = p + step;
    let nextTrial = r;
    if (nextPart >= study.partCount) {
      nextPart = 0;
      nextTrial = r + 1;
    } else if (nextPart < 0) {
      nextPart = study.partCount - 1;
      nextTrial = r - 1;
    }
    if (nextTrial < 0 || nextTrial >= study.trialCount) return;
    document
      .getElementById(cellId(study.id, operator, nextPart, nextTrial))
      ?.focus();
  };

  const headerActions = canEdit ? (
    <>
      <Button
        size="xs"
        className="gap-1"
        aria-label={t("quality:msa.saveReadings")}
        disabled={!dirty || invalid}
        loading={update.isPending}
        onClick={() => void save()}
      >
        <Save aria-hidden className="size-3" />
        <TopBarLabel className="hidden sm:inline">
          {t("quality:msa.saveReadings")}
        </TopBarLabel>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("common:actions.moreActions")}
              title={t("common:actions.moreActions")}
            />
          }
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t("quality:msa.editSetup")}
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden />
            {t("quality:msa.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  ) : undefined;

  const operatorName = study.operators[operator] ?? "";

  return (
    <>
      <PageTitle title={`${study.name} · ${t("quality:msa.title")}`} />
      <WorkspaceLayout
        title={study.name}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          <header className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">
                {t(METHOD_KEYS[study.method].label)}
              </span>
              {study.verdict && <VerdictBadge verdict={study.verdict} />}
            </div>
            <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
              {study.name}
            </h1>
            <p className="text-muted-foreground text-xs">
              {t("quality:msa.sizeLong", {
                operators: study.operators.length,
                parts: study.partCount,
                trials: study.trialCount,
              })}
            </p>
          </header>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
            <aside className="min-w-0 lg:sticky lg:top-0 lg:order-2">
              <CollapsibleProperties>
                <PropertyPanel title={t("quality:msa.properties")}>
                  <PropertyRow label={t("quality:msa.methodLabel")}>
                    {t(METHOD_KEYS[study.method].label)}
                  </PropertyRow>
                  <PropertyRow label={t("quality:msa.studiedOn")}>
                    {shortDate(`${study.studiedOn}T00:00:00`, i18n.language)}
                  </PropertyRow>
                  <PropertyRow label={t("quality:msa.operators")}>
                    <span className="break-words">
                      {study.operators.join(", ")}
                    </span>
                  </PropertyRow>
                  <PropertyRow label={t("quality:msa.size")}>
                    {t("quality:msa.sizeValue", {
                      operators: study.operators.length,
                      parts: study.partCount,
                      trials: study.trialCount,
                    })}
                  </PropertyRow>
                  <PropertyRow label={t("quality:msa.unit")}>
                    {study.unit ?? "–"}
                  </PropertyRow>
                  <PropertyRow label={t("quality:msa.tolerance")}>
                    {study.tolerance === null
                      ? "–"
                      : `${formatNumber(study.tolerance, { maximumFractionDigits: 6 })}${study.unit ? ` ${study.unit}` : ""}`}
                  </PropertyRow>
                </PropertyPanel>
                {study.note && (
                  <p className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
                    {study.note}
                  </p>
                )}
                {study.updatedBy && (
                  <p className="mt-2 text-muted-foreground text-xs">
                    {t("quality:msa.updatedBy", {
                      when: shortDate(study.updatedAt, i18n.language),
                      name: study.updatedBy.name,
                    })}
                  </p>
                )}
              </CollapsibleProperties>
            </aside>

            <div className="flex min-w-0 flex-col gap-8 lg:order-1">
              <QualitySection
                id="quality-study-readings-heading"
                title={t("quality:msa.readings")}
                badge={
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {t("quality:msa.filled", {
                      filled,
                      total: study.total,
                    })}
                  </span>
                }
              >
                <Tabs
                  value={operator}
                  onValueChange={(value) => setOperator(Number(value))}
                >
                  <div className="max-w-full overflow-x-auto">
                    <TabsList>
                      {study.operators.map((name, index) => (
                        <TabsTab key={name} value={index}>
                          {name}
                        </TabsTab>
                      ))}
                    </TabsList>
                  </div>
                </Tabs>
                <div className="overflow-x-auto rounded-md border border-border/80">
                  <table className="w-full text-xs">
                    <caption className="sr-only">
                      {`${t("quality:msa.readings")} · ${operatorName}`}
                    </caption>
                    <thead className="bg-muted/50 text-muted-foreground">
                      <tr>
                        <th
                          scope="col"
                          className="w-20 px-2 py-1.5 text-start font-medium"
                        >
                          {t("quality:msa.part")}
                        </th>
                        {Array.from({ length: study.trialCount }, (_, r) => (
                          <th
                            // biome-ignore lint/suspicious/noArrayIndexKey: trials are positions
                            key={r}
                            scope="col"
                            className="px-2 py-1.5 text-start font-medium"
                          >
                            {t("quality:msa.trialN", { n: r + 1 })}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {Array.from({ length: study.partCount }, (_, p) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: parts are positions
                        <tr key={p}>
                          <th
                            scope="row"
                            className="px-2 py-1 text-start font-medium tabular-nums"
                          >
                            {p + 1}
                          </th>
                          {Array.from({ length: study.trialCount }, (_, r) => {
                            const value = draft[operator]?.[p]?.[r] ?? "";
                            const bad =
                              Number.isNaN(parsed[operator]?.[p]?.[r]) &&
                              value.trim() !== "";
                            return (
                              // biome-ignore lint/suspicious/noArrayIndexKey: trials are positions
                              <td key={r} className="px-1 py-1">
                                <Input
                                  id={cellId(study.id, operator, p, r)}
                                  inputMode="decimal"
                                  size="sm"
                                  className="min-w-20 tabular-nums"
                                  aria-label={t("quality:msa.readingLabel", {
                                    operator: operatorName,
                                    part: p + 1,
                                    trial: r + 1,
                                  })}
                                  aria-invalid={bad || undefined}
                                  readOnly={!canEdit}
                                  value={value}
                                  onChange={(event) =>
                                    setCell(operator, p, r, event.target.value)
                                  }
                                  onKeyDown={(event) => onKeyDown(event, p, r)}
                                />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-muted-foreground text-xs">
                    {t("quality:msa.readingsHint")}
                  </p>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      {dirty && (
                        <span className="text-muted-foreground text-xs">
                          {t("quality:msa.unsaved")}
                        </span>
                      )}
                      <Button
                        size="sm"
                        disabled={!dirty || invalid}
                        loading={update.isPending}
                        onClick={() => void save()}
                      >
                        {t("quality:msa.saveReadings")}
                      </Button>
                    </div>
                  )}
                </div>
                {saveError && (
                  <p
                    role="alert"
                    className="text-destructive-foreground text-sm"
                  >
                    {saveError}
                  </p>
                )}
              </QualitySection>

              <QualitySection
                id="quality-study-results-heading"
                title={t("quality:msa.results")}
              >
                {study.results ? (
                  <GaugeStudyResultsView
                    results={study.results}
                    operators={study.operators}
                    unit={study.unit}
                  />
                ) : (
                  <SectionEmpty>
                    {t("quality:msa.resultsPending", { total: study.total })}
                  </SectionEmpty>
                )}
              </QualitySection>
            </div>
          </div>
        </div>
      </WorkspaceLayout>

      <GaugeStudySetupDialog
        workspaceId={workspaceId}
        registerItemId={gaugeId}
        study={study}
        open={editing}
        onOpenChange={setEditing}
      />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("quality:msa.deleteTitle", { name: study.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("quality:msa.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={onDelete}
            >
              {t("quality:msa.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

const cellId = (studyId: string, o: number, p: number, r: number) =>
  `study-${studyId}-${o}-${p}-${r}`;
