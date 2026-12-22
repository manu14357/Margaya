import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ClipboardList,
  Copy,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { CharacteristicProposals } from "@/components/ai-plant/characteristic-proposals";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { BalloonLink } from "@/components/drawing/balloon-link";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { CharacteristicProposal } from "@/fetchers/ai/plant";
import type {
  Characteristic,
  CharacteristicInput,
  PlanDetail,
  UpdatePlanInput,
} from "@/fetchers/quality/inspection";
import { useGaugeTypes } from "@/hooks/queries/quality/use-gauge-types";
import {
  useDeleteInspectionPlan,
  useInspectionPlan,
  usePlanStep,
  useSamplingPreview,
  useUpdateInspectionPlan,
} from "@/hooks/queries/quality/use-inspection";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
  shortDate,
} from "../quality-states";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SectionEmpty,
} from "../quality-ui";
import {
  AQL_LEVELS,
  AQL_VALUES,
  CHARACTERISTIC_KINDS,
  type CharacteristicKind,
  FREQUENCIES,
  type Frequency,
  limitsText,
  planStatusVariant,
  SAMPLING_RULES,
  type SamplingRule,
  useInspectionLabels,
} from "./inspection-labels";
import { toNumber } from "./lot-cells";
import { OpenLotDialog } from "./open-lot-dialog";
import { cleanParameters, PlanGuide, type PlanParameter } from "./plan-guide";
import {
  type PlanTarget,
  PlanTargetFields,
  targetProblem,
} from "./plan-target-fields";

const PLAN_RECORD = "inspection_plan";
const STEP_TOAST = {
  activate: "quality:plans.toast.activate",
  revise: "quality:plans.toast.revise",
  archive: "quality:plans.toast.archive",
} as const;
const MAX_CHARACTERISTICS = 100;
const MAX_PARAMETERS = 50;

export default function InspectionPlanPage({
  workspaceId,
  planId,
}: {
  workspaceId: string;
  planId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <PlanContent workspaceId={workspaceId} planId={planId} />
    </AppGate>
  );
}

function PlanContent({
  workspaceId,
  planId,
}: {
  workspaceId: string;
  planId: string;
}) {
  const { t } = useTranslation();
  const plan = useInspectionPlan(workspaceId, planId);
  const back = (
    <TopBarBack
      label={t("quality:plans.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab: "inspections" }}
        />
      }
    />
  );
  if (plan.data) {
    return (
      <PlanView
        key={plan.data.id}
        workspaceId={workspaceId}
        plan={plan.data}
        back={back}
      />
    );
  }
  const status = plan.error instanceof HttpError ? plan.error.status : 0;
  return (
    <>
      <PageTitle title={t("quality:title")} />
      <WorkspaceLayout title={t("quality:title")} back={back}>
        {plan.isPending ? (
          <RecordPageSkeleton />
        ) : status === 404 || status === 403 ? (
          <QualityEmpty
            icon={<ClipboardList aria-hidden />}
            title={
              status === 404
                ? t("quality:plans.notFoundTitle")
                : t("quality:noAccess.title")
            }
            description={
              status === 404
                ? t("quality:plans.notFoundDescription")
                : t("quality:noAccess.description")
            }
          />
        ) : (
          <QualityLoadError onRetry={() => void plan.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

/** One characteristic while the draft is edited (numbers as typed text). */
type Draft = {
  key: string | null;
  name: string;
  kind: CharacteristicKind;
  nominal: string;
  lowerLimit: string;
  upperLimit: string;
  unit: string;
  choices: string;
  acceptedChoices: string[];
  method: string;
  gaugeKind: string;
  gaugeId: string | null;
  frequency: Frequency;
  frequencyN: string;
  critical: boolean;
  reactionPlan: string;
  /** Shown only: the API keeps it by the row's key. */
  balloon: { number: number; drawingId: string } | null;
};

const text = (value: number | null) => (value === null ? "" : String(value));
const choiceList = (value: string) =>
  [...new Set(value.split(/[,\n]/).map((part) => part.trim()))].filter(Boolean);

function draftOf(row: Characteristic): Draft {
  return {
    key: row.key,
    name: row.name,
    kind: row.kind,
    nominal: text(row.nominal),
    lowerLimit: text(row.lowerLimit),
    upperLimit: text(row.upperLimit),
    unit: row.unit ?? "",
    choices: row.choices.join(", "),
    acceptedChoices: row.acceptedChoices,
    method: row.method ?? "",
    gaugeKind: row.gaugeKind ?? "",
    gaugeId: row.gauge?.id ?? null,
    frequency: row.frequency,
    frequencyN: text(row.frequencyN),
    critical: row.critical,
    reactionPlan: row.reactionPlan ?? "",
    balloon:
      row.balloonNumber !== null && row.drawingId
        ? { number: row.balloonNumber, drawingId: row.drawingId }
        : null,
  };
}

const blank = (): Draft => ({
  key: null,
  name: "",
  kind: "number",
  nominal: "",
  lowerLimit: "",
  upperLimit: "",
  unit: "",
  choices: "",
  acceptedChoices: [],
  method: "",
  gaugeKind: "",
  gaugeId: null,
  frequency: "every_lot",
  frequencyN: "",
  critical: false,
  reactionPlan: "",
  balloon: null,
});

/** A proposed characteristic as a row of the editor. */
export const proposalDraft = (row: CharacteristicProposal): Draft => ({
  ...blank(),
  name: row.name,
  kind: row.kind,
  nominal: text(row.nominal),
  lowerLimit: text(row.lowerLimit),
  upperLimit: text(row.upperLimit),
  unit: row.unit ?? "",
  choices: row.choices.join(", "),
  acceptedChoices: row.acceptedChoices,
  method: row.method ?? "",
  gaugeKind: row.gaugeKind ?? "",
  critical: row.critical,
});

/** The body the API takes, or the key of what is wrong. */
export function characteristicInput(
  draft: Draft,
): CharacteristicInput | { problem: string } {
  if (!draft.name.trim()) return { problem: "quality:plans.problems.name" };
  const nominal = toNumber(draft.nominal);
  const lowerLimit = toNumber(draft.lowerLimit);
  const upperLimit = toNumber(draft.upperLimit);
  if ([nominal, lowerLimit, upperLimit].some((value) => Number.isNaN(value))) {
    return { problem: "quality:plans.problems.number" };
  }
  if (lowerLimit !== null && upperLimit !== null && lowerLimit > upperLimit) {
    return { problem: "quality:plans.problems.limits" };
  }
  const choices = choiceList(draft.choices);
  if (draft.kind === "choice" && choices.length < 2) {
    return { problem: "quality:plans.problems.choices" };
  }
  const frequencyN = toNumber(draft.frequencyN);
  if (
    draft.frequency === "every_nth_lot" &&
    (frequencyN === null || Number.isNaN(frequencyN) || frequencyN < 2)
  ) {
    return { problem: "quality:plans.problems.frequency" };
  }
  return {
    ...(draft.key ? { key: draft.key } : {}),
    name: draft.name.trim(),
    kind: draft.kind,
    nominal: draft.kind === "number" ? nominal : null,
    lowerLimit: draft.kind === "number" ? lowerLimit : null,
    upperLimit: draft.kind === "number" ? upperLimit : null,
    unit: draft.kind === "number" ? draft.unit.trim() || null : null,
    choices: draft.kind === "choice" ? choices : [],
    acceptedChoices:
      draft.kind === "choice"
        ? draft.acceptedChoices.filter((choice) => choices.includes(choice))
        : [],
    method: draft.method.trim() || null,
    gaugeKind: draft.gaugeKind.trim() || null,
    gaugeId: draft.gaugeId,
    frequency: draft.frequency,
    frequencyN:
      draft.frequency === "every_nth_lot" ? Math.round(frequencyN ?? 2) : null,
    critical: draft.critical,
    reactionPlan: draft.reactionPlan.trim() || null,
  };
}

/** Everything a draft's form holds. */
type PlanForm = {
  name: string;
  description: string;
  parameters: PlanParameter[];
  target: PlanTarget;
  rule: SamplingRule;
  count: string;
  percent: string;
  level: string;
  aql: string;
  review: boolean;
  drafts: Draft[];
};

const formOf = (plan: PlanDetail): PlanForm => ({
  name: plan.name,
  description: plan.description ?? "",
  parameters: plan.parameters.map((row) => ({ ...row })),
  target: {
    usage: plan.usage,
    item: plan.item
      ? { ...plan.item, revision: plan.item.revision ?? "" }
      : null,
    operationId: plan.operation?.id ?? null,
    supplierId: plan.supplier?.id ?? null,
  },
  rule: plan.samplingRule,
  count: text(plan.sampleCount),
  percent: text(plan.samplePercent),
  level: plan.aqlLevel ?? "II",
  aql: text(plan.aqlValue ?? 1),
  review: plan.reviewRequired,
  drafts: plan.characteristics.map(draftOf),
});

function PlanView({
  workspaceId,
  plan,
  back,
}: {
  workspaceId: string;
  plan: PlanDetail;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useInspectionLabels();
  const {
    canUpdateInspectionPlans,
    canCreateQualityIssues,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const mayEdit = !isCheckingPermissions && canUpdateInspectionPlans();
  const editing = mayEdit && plan.status === "draft";
  const ids = {
    name: useId(),
    description: useId(),
    parameters: useId(),
    rule: useId(),
    count: useId(),
    percent: useId(),
    level: useId(),
    aql: useId(),
    review: useId(),
  };

  // The form while it differs from the saved plan. Null shows the plan as it
  // is now, so a colleague's save comes through and never clears typed text.
  const [edited, setEdited] = useState<PlanForm | null>(null);
  const latest = useRef(edited);
  useEffect(() => {
    latest.current = edited;
  }, [edited]);
  const dirty = editing && edited !== null;
  const form = useMemo(
    () => (editing ? edited : null) ?? formOf(plan),
    [editing, edited, plan],
  );
  const { name, description, target, rule, count, percent, level, aql } = form;
  const { review, drafts, parameters } = form;
  const cleaned = cleanParameters(parameters);
  const change = (patch: Partial<PlanForm>) =>
    setEdited((current) => ({ ...(current ?? formOf(plan)), ...patch }));
  const changeDrafts = (next: (rows: Draft[]) => Draft[]) =>
    setEdited((current) => {
      const base = current ?? formOf(plan);
      return { ...base, drafts: next(base.drafts) };
    });
  const takeProposal = (draft: Draft) => {
    changeDrafts((rows) => [...rows, draft]);
    toast.success(t("ai:plant.characteristics.added", { name: draft.name }), {
      action: {
        label: t("ai:plant.undo"),
        onClick: () =>
          changeDrafts((rows) =>
            rows.filter(
              (entry) => entry.key !== null || entry.name !== draft.name,
            ),
          ),
      },
    });
  };
  const [openingLot, setOpeningLot] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = useUpdateInspectionPlan(workspaceId, plan.id);
  const step = usePlanStep(workspaceId, plan.id);
  const remove = useDeleteInspectionPlan(workspaceId);

  const inputs = drafts.map(characteristicInput);
  const percentValue = Number(typedDecimal(percent));
  const problem =
    (!name.trim() && "quality:plans.problems.planName") ||
    cleaned.problem ||
    (plan.revision === 1 ? targetProblem(target) : null) ||
    (rule === "first_n" &&
      !(Number(count) >= 1) &&
      "quality:plans.problems.count") ||
    (rule === "percent" &&
      !(percentValue > 0 && percentValue <= 100) &&
      "quality:plans.problems.percent") ||
    inputs.find((input): input is { problem: string } => "problem" in input)
      ?.problem ||
    null;

  const body = (): UpdatePlanInput => ({
    name: name.trim(),
    description: description.trim() || null,
    parameters: cleaned.rows,
    ...(plan.revision === 1
      ? {
          usage: target.usage,
          itemId: target.item?.id ?? null,
          operationId: target.operationId,
          supplierId: target.supplierId,
        }
      : {}),
    samplingRule: rule,
    sampleCount: rule === "first_n" ? Math.round(Number(count)) : null,
    samplePercent: rule === "percent" ? percentValue : null,
    aqlLevel: rule === "aql" ? (level as (typeof AQL_LEVELS)[number]) : null,
    aqlValue: rule === "aql" ? Number(aql) : null,
    reviewRequired: review,
    characteristics: inputs.filter(
      (input): input is CharacteristicInput => !("problem" in input),
    ),
  });

  const saveDraft = async (then?: () => void) => {
    try {
      await update.mutateAsync(body());
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
      return;
    }
    // Typed in again while it was saving: that stays, and nothing follows.
    const complete = latest.current === edited;
    if (complete) setEdited(null);
    if (complete && then) then();
    else toast.success(t("quality:plans.toast.saved"));
  };
  const activate = () =>
    dirty ? void saveDraft(() => runStep("activate")) : runStep("activate");

  const runStep = (which: "activate" | "revise" | "archive") =>
    step.mutate(which, {
      onSuccess: (next) => {
        toast.success(t(STEP_TOAST[which]));
        if (next.id !== plan.id) {
          void navigate({
            to: "/dashboard/workspace/$workspaceId/quality/plans/$planId",
            params: { workspaceId, planId: next.id },
          });
        }
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("quality:toast.saveError"))),
    });

  const newest = plan.revisions[0]?.id === plan.id;
  const hasDraft = plan.revisions.some((row) => row.status === "draft");
  const busy = update.isPending || step.isPending || remove.isPending;

  const headerActions = (
    <>
      {editing && (
        <Button
          size="xs"
          variant="outline"
          className="gap-1"
          disabled={!dirty || Boolean(problem) || busy}
          loading={update.isPending}
          aria-label={t("quality:plans.save")}
          onClick={() => void saveDraft()}
        >
          <Save aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:plans.save")}
          </TopBarLabel>
        </Button>
      )}
      {editing && (
        <Button
          size="xs"
          className="gap-1"
          disabled={Boolean(problem) || drafts.length === 0 || busy}
          loading={step.isPending}
          aria-label={t("quality:plans.activate")}
          data-tip="page.primary"
          onClick={activate}
        >
          <CheckCircle2 aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:plans.activate")}
          </TopBarLabel>
        </Button>
      )}
      {plan.status === "active" &&
        !isCheckingPermissions &&
        canCreateQualityIssues() && (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            aria-label={t("quality:lots.open")}
            onClick={() => setOpeningLot(true)}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">
              {t("quality:lots.open")}
            </TopBarLabel>
          </Button>
        )}
      {mayEdit && plan.status !== "draft" && newest && !hasDraft && (
        <Button
          size="xs"
          variant={plan.status === "active" ? "outline" : "default"}
          className="gap-1"
          disabled={busy}
          aria-label={t("quality:plans.revise")}
          onClick={() => runStep("revise")}
        >
          <Copy aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:plans.revise")}
          </TopBarLabel>
        </Button>
      )}
      {mayEdit && plan.status === "active" && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          disabled={busy}
          aria-label={t("quality:plans.archive")}
          onClick={() => runStep("archive")}
        >
          <Archive aria-hidden className="size-3" />
          <TopBarLabel className="hidden md:inline">
            {t("quality:plans.archive")}
          </TopBarLabel>
        </Button>
      )}
      {editing && plan.lotCount === 0 && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          disabled={busy}
          aria-label={t("quality:plans.delete")}
          onClick={() => setDeleting(true)}
        >
          <Trash2 aria-hidden className="size-3" />
        </Button>
      )}
    </>
  );

  const setDraft = (index: number, patch: Partial<Draft>) =>
    changeDrafts((rows) =>
      rows.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    );
  const move = (index: number, by: -1 | 1) =>
    changeDrafts((rows) => {
      const next = [...rows];
      const [row] = next.splice(index, 1);
      if (row) next.splice(index + by, 0, row);
      return next;
    });

  return (
    <>
      <PageTitle title={`${plan.number} · ${plan.name}`} />
      <WorkspaceLayout
        title={plan.number}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          <header className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-muted-foreground text-xs">
                {plan.number}
              </span>
              <Badge variant={planStatusVariant(plan.status)}>
                {labels.planStatus[plan.status]}
              </Badge>
              <span className="text-muted-foreground text-xs">
                {t("quality:plans.revisionShort", { revision: plan.revision })}
              </span>
            </div>
            <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
              {plan.name}
            </h1>
            <MetaLine
              parts={[
                labels.usage[plan.usage],
                plan.item ? `${plan.item.number} · ${plan.item.name}` : null,
                plan.operation?.name,
                plan.supplier?.name,
              ]}
            />
            {!editing && plan.status === "draft" && !mayEdit && (
              <p className="text-muted-foreground text-xs">
                {t("quality:plans.readOnly")}
              </p>
            )}
            {mayEdit && plan.status !== "draft" && (
              <p className="text-muted-foreground text-xs">
                {t("quality:plans.lockedHint")}
              </p>
            )}
          </header>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="order-2 flex min-w-0 flex-col gap-6 lg:order-1">
              {!editing && (
                <PlanGuide
                  id="plan-guide"
                  text={plan.description}
                  parameters={plan.parameters}
                />
              )}
              {editing && (
                <QualitySection
                  id="plan-details"
                  title={t("quality:plans.sections.details")}
                >
                  <div className="grid gap-4 rounded-md border border-border bg-card p-3">
                    <div className="space-y-1.5">
                      <Label htmlFor={ids.name}>
                        {t("quality:plans.fields.name")}
                      </Label>
                      <Input
                        id={ids.name}
                        value={name}
                        maxLength={200}
                        onChange={(event) =>
                          change({ name: event.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={ids.description}>
                        {t("quality:plans.guide.instructions")}
                      </Label>
                      <Textarea
                        id={ids.description}
                        value={description}
                        maxLength={20_000}
                        rows={5}
                        aria-describedby={`${ids.description}-hint`}
                        onChange={(event) =>
                          change({ description: event.target.value })
                        }
                      />
                      <p
                        id={`${ids.description}-hint`}
                        className="text-muted-foreground text-xs"
                      >
                        {t("quality:plans.guide.instructionsHint")}
                      </p>
                    </div>
                    <ParametersEditor
                      id={ids.parameters}
                      rows={parameters}
                      onChange={(next) => change({ parameters: next })}
                    />
                    <PlanTargetFields
                      workspaceId={workspaceId}
                      value={target}
                      onChange={(next) => change({ target: next })}
                      disabled={plan.revision > 1}
                    />
                  </div>
                </QualitySection>
              )}

              <QualitySection
                id="plan-sampling"
                title={t("quality:plans.sections.sampling")}
              >
                {editing ? (
                  <div className="grid gap-4 rounded-md border border-border bg-card p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={ids.rule}>
                        {t("quality:plans.fields.samplingRule")}
                      </Label>
                      <Select
                        value={rule}
                        onValueChange={(next) =>
                          next && change({ rule: next as SamplingRule })
                        }
                      >
                        <SelectTrigger id={ids.rule} className="w-full">
                          <SelectValue>{labels.samplingRule[rule]}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {SAMPLING_RULES.map((value) => (
                            <SelectItem key={value} value={value}>
                              {labels.samplingRule[value]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {rule === "first_n" && (
                      <div className="space-y-1.5">
                        <Label htmlFor={ids.count}>
                          {t("quality:plans.fields.sampleCount")}
                        </Label>
                        <Input
                          id={ids.count}
                          inputMode="numeric"
                          value={count}
                          onChange={(event) =>
                            change({ count: event.target.value })
                          }
                        />
                      </div>
                    )}
                    {rule === "percent" && (
                      <div className="space-y-1.5">
                        <Label htmlFor={ids.percent}>
                          {t("quality:plans.fields.samplePercent")}
                        </Label>
                        <Input
                          id={ids.percent}
                          inputMode="decimal"
                          value={percent}
                          onChange={(event) =>
                            change({ percent: event.target.value })
                          }
                        />
                      </div>
                    )}
                    {rule === "aql" && (
                      <>
                        <div className="space-y-1.5">
                          <Label htmlFor={ids.level}>
                            {t("quality:plans.fields.aqlLevel")}
                          </Label>
                          <Select
                            value={level}
                            onValueChange={(next) =>
                              next && change({ level: String(next) })
                            }
                          >
                            <SelectTrigger id={ids.level} className="w-full">
                              <SelectValue>{level}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {AQL_LEVELS.map((value) => (
                                <SelectItem key={value} value={value}>
                                  {value}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={ids.aql}>
                            {t("quality:plans.fields.aqlValue")}
                          </Label>
                          <Select
                            value={aql}
                            onValueChange={(next) =>
                              next && change({ aql: String(next) })
                            }
                          >
                            <SelectTrigger id={ids.aql} className="w-full">
                              <SelectValue>{aql}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {AQL_VALUES.map((value) => (
                                <SelectItem key={value} value={String(value)}>
                                  {value}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )}
                    <div className="flex items-center gap-3 sm:col-span-2">
                      <Switch
                        id={ids.review}
                        checked={review}
                        onCheckedChange={(checked) =>
                          change({ review: checked })
                        }
                      />
                      <Label htmlFor={ids.review} className="font-normal">
                        {t("quality:plans.fields.reviewRequired")}
                      </Label>
                    </div>
                    {rule === "aql" && (
                      <AqlPreview
                        workspaceId={workspaceId}
                        level={level}
                        aql={aql}
                      />
                    )}
                  </div>
                ) : (
                  <div className="rounded-md border border-border bg-card p-3 text-sm">
                    <p>
                      {plan.samplingRule === "aql"
                        ? t("quality:plans.samplingAql", {
                            level: plan.aqlLevel,
                            aql: plan.aqlValue,
                          })
                        : plan.samplingRule === "first_n"
                          ? t("quality:plans.samplingFirstN", {
                              count: plan.sampleCount ?? 1,
                            })
                          : plan.samplingRule === "percent"
                            ? t("quality:plans.samplingPercent", {
                                percent: plan.samplePercent,
                              })
                            : labels.samplingRule.all}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {plan.reviewRequired
                        ? t("quality:plans.reviewOn")
                        : t("quality:plans.reviewOff")}
                    </p>
                    {plan.samplingRule === "aql" && plan.aqlLevel && (
                      <AqlPreview
                        workspaceId={workspaceId}
                        level={plan.aqlLevel}
                        aql={String(plan.aqlValue ?? 1)}
                      />
                    )}
                  </div>
                )}
              </QualitySection>

              <QualitySection
                id="plan-characteristics"
                title={t("quality:plans.sections.characteristics")}
                badge={
                  <Badge variant="secondary">
                    {editing ? drafts.length : plan.characteristics.length}
                  </Badge>
                }
                actions={
                  editing && drafts.length < MAX_CHARACTERISTICS ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="gap-1"
                      onClick={() => changeDrafts((rows) => [...rows, blank()])}
                    >
                      <Plus aria-hidden className="size-3" />
                      {t("quality:plans.addCharacteristic")}
                    </Button>
                  ) : undefined
                }
              >
                {editing ? (
                  drafts.length === 0 ? (
                    <SectionEmpty>
                      {t("quality:plans.noCharacteristics")}
                    </SectionEmpty>
                  ) : (
                    <ol className="flex flex-col gap-3">
                      {drafts.map((draft, index) => (
                        <CharacteristicEditor
                          // Rows have no id until saved; position is their identity.
                          // biome-ignore lint/suspicious/noArrayIndexKey: draft rows
                          key={index}
                          workspaceId={workspaceId}
                          index={index}
                          draft={draft}
                          count={drafts.length}
                          problem={(() => {
                            const input = inputs[index];
                            return input && "problem" in input
                              ? input.problem
                              : null;
                          })()}
                          onChange={(patch) => setDraft(index, patch)}
                          onMove={(by) => move(index, by)}
                          onRemove={() =>
                            changeDrafts((rows) =>
                              rows.filter((_, at) => at !== index),
                            )
                          }
                        />
                      ))}
                    </ol>
                  )
                ) : plan.characteristics.length === 0 ? (
                  <SectionEmpty>
                    {t("quality:plans.noCharacteristics")}
                  </SectionEmpty>
                ) : (
                  <CharacteristicTable
                    workspaceId={workspaceId}
                    rows={plan.characteristics}
                  />
                )}
                {editing && (
                  <CharacteristicProposals
                    planId={plan.id}
                    current={drafts.map((draft) => draft.name)}
                    full={drafts.length >= MAX_CHARACTERISTICS}
                    onTake={(row) => takeProposal(proposalDraft(row))}
                  />
                )}
                {editing && problem && (
                  <p
                    role="status"
                    className="text-destructive-foreground text-xs"
                  >
                    {t(problem)}
                  </p>
                )}
              </QualitySection>

              <RecordHistory
                workspaceId={workspaceId}
                recordType={PLAN_RECORD}
                recordId={plan.id}
                describeAction={(action) =>
                  action === "activated"
                    ? t("quality:plans.history.activated")
                    : action === "archived"
                      ? t("quality:plans.history.archived")
                      : action === "revised"
                        ? t("quality:plans.history.revised")
                        : null
                }
              />
            </div>

            <div className="order-1 flex flex-col gap-4 lg:order-2">
              <PropertyPanel title={t("quality:plans.sections.properties")}>
                <PropertyRow label={t("quality:plans.fields.usage")}>
                  {labels.usage[plan.usage]}
                </PropertyRow>
                <PropertyRow label={t("quality:plans.fields.item")}>
                  {plan.item ? (
                    <span className="min-w-0 truncate">
                      {plan.item.number} · {plan.item.name}
                    </span>
                  ) : (
                    "–"
                  )}
                </PropertyRow>
                {plan.item && (
                  <PropertyRow label={t("quality:controlPlan.title")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/quality/control-plans/$itemId"
                      params={{ workspaceId, itemId: plan.item.id }}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {t("quality:controlPlan.open")}
                    </Link>
                  </PropertyRow>
                )}
                <PropertyRow label={t("quality:plans.fields.lots")}>
                  {plan.lotCount}
                </PropertyRow>
                <PropertyRow label={t("quality:plans.fields.activatedAt")}>
                  {shortDate(plan.activatedAt, i18n.language)}
                </PropertyRow>
              </PropertyPanel>
              <section
                aria-labelledby="plan-revisions"
                className="rounded-lg border border-border bg-card px-3 py-2"
              >
                <h2 id="plan-revisions" className="py-1 font-semibold text-sm">
                  {t("quality:plans.sections.revisions")}
                </h2>
                <ul className="divide-y divide-border/60">
                  {plan.revisions.map((row) => (
                    <li
                      key={row.id}
                      className="flex min-h-9 items-center gap-2 text-sm"
                    >
                      {row.id === plan.id ? (
                        <span className="font-medium">
                          {t("quality:plans.revisionShort", {
                            revision: row.revision,
                          })}
                        </span>
                      ) : (
                        <Link
                          to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
                          params={{ workspaceId, planId: row.id }}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          {t("quality:plans.revisionShort", {
                            revision: row.revision,
                          })}
                        </Link>
                      )}
                      <Badge variant={planStatusVariant(row.status)}>
                        {labels.planStatus[row.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>
      </WorkspaceLayout>
      <ConfirmDelete
        name={plan.number}
        description={t("quality:plans.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(plan.id, {
            onSuccess: () => {
              toast.success(t("quality:plans.toast.deleted"));
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: "inspections" },
              });
            },
            onError: (caught) =>
              toast.error(errorText(caught, t("quality:toast.saveError"))),
          })
        }
      />
      {plan.status === "active" && (
        <OpenLotDialog
          workspaceId={workspaceId}
          planId={plan.id}
          open={openingLot}
          onOpenChange={setOpeningLot}
          onOpened={(lotId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/quality/lots/$lotId",
              params: { workspaceId, lotId },
            })
          }
        />
      )}
    </>
  );
}

/** Code letter, sample and accept/reject numbers for a few lot sizes. */
function AqlPreview({
  workspaceId,
  level,
  aql,
}: {
  workspaceId: string;
  level: string;
  aql: string;
}) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  const [lotSize, setLotSize] = useState("500");
  const id = useId();
  const valid = Number(lotSize) >= 1;
  const preview = useSamplingPreview(
    workspaceId,
    valid ? { lotSize: String(Math.round(Number(lotSize))), level, aql } : null,
  );
  return (
    <div className="space-y-2 sm:col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id} className="text-muted-foreground text-xs">
          {t("quality:plans.previewFor")}
        </Label>
        <Input
          id={id}
          inputMode="numeric"
          value={lotSize}
          onChange={(event) => setLotSize(event.target.value)}
          className="h-7.5 w-28"
        />
      </div>
      {preview.data && (
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 text-start font-normal">
                {t("quality:plans.preview.severity")}
              </th>
              <th className="py-1 text-end font-normal">
                {t("quality:plans.preview.letter")}
              </th>
              <th className="py-1 text-end font-normal">
                {t("quality:plans.preview.sample")}
              </th>
              <th className="py-1 text-end font-normal">
                {t("quality:plans.preview.acceptReject")}
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {preview.data.map((row) => (
              <tr key={row.severity} className="border-border/60 border-t">
                <td className="py-1">{labels.severity[row.severity]}</td>
                <td className="py-1 text-end">{row.codeLetter}</td>
                <td className="py-1 text-end">{row.sampleSize}</td>
                <td className="py-1 text-end">
                  {row.accept} / {row.reject}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function CharacteristicTable({
  workspaceId,
  rows,
}: {
  workspaceId: string;
  rows: readonly Characteristic[];
}) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  return (
    <ol className="flex flex-col divide-y divide-border rounded-md border border-border bg-card">
      {rows.map((row, index) => (
        <li key={row.id} className="flex flex-col gap-1 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs tabular-nums">
              {index + 1}.
            </span>
            {row.balloonNumber !== null && row.drawingId && (
              <BalloonLink
                workspaceId={workspaceId}
                drawingId={row.drawingId}
                number={row.balloonNumber}
              />
            )}
            <span className="font-medium text-sm">{row.name}</span>
            {row.critical && (
              <Badge variant="error">
                {t("quality:plans.fields.critical")}
              </Badge>
            )}
            <Badge variant="outline">{labels.kind[row.kind]}</Badge>
          </div>
          <MetaLine
            parts={[
              row.kind === "number"
                ? limitsText(row.lowerLimit, row.upperLimit, row.unit) ||
                  t("quality:plans.noLimits")
                : row.kind === "choice"
                  ? t("quality:plans.accepts", {
                      choices: row.acceptedChoices.join(", ") || "–",
                    })
                  : null,
              row.nominal !== null
                ? t("quality:plans.nominalValue", { value: row.nominal })
                : null,
              row.method,
              row.gauge
                ? `${row.gauge.number} · ${row.gauge.name}`
                : row.gaugeKind,
              row.frequency === "every_nth_lot"
                ? t("quality:plans.everyNth", { count: row.frequencyN ?? 2 })
                : labels.frequency[row.frequency],
            ]}
          />
          {row.reactionPlan && (
            <p className="text-muted-foreground text-xs">
              {t("quality:plans.fields.reactionPlan")}: {row.reactionPlan}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Name and value rows, in order; empty rows are dropped on save. */
function ParametersEditor({
  id,
  rows,
  onChange,
}: {
  id: string;
  rows: PlanParameter[];
  onChange: (rows: PlanParameter[]) => void;
}) {
  const { t } = useTranslation();
  const set = (index: number, patch: Partial<PlanParameter>) =>
    onChange(
      rows.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    );
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="font-medium text-sm">
        {t("quality:plans.guide.parameters")}
      </legend>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {t("quality:plans.guide.parametersHint")}
      </p>
      {rows.map((row, index) => (
        <div
          // Rows have no id of their own; the position is the identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]"
        >
          <Input
            aria-label={t("quality:plans.guide.parameterName", {
              n: index + 1,
            })}
            placeholder={t("quality:plans.guide.namePlaceholder")}
            value={row.name}
            maxLength={100}
            className="col-span-2 sm:col-span-1"
            onChange={(event) => set(index, { name: event.target.value })}
          />
          <Input
            aria-label={t("quality:plans.guide.parameterValue", {
              n: index + 1,
            })}
            placeholder={t("quality:plans.guide.valuePlaceholder")}
            value={row.value}
            maxLength={500}
            onChange={(event) => set(index, { value: event.target.value })}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t("quality:plans.guide.removeParameter", {
              n: index + 1,
            })}
            onClick={() => onChange(rows.filter((_, at) => at !== index))}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      {rows.length < MAX_PARAMETERS && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="gap-1"
          onClick={() => onChange([...rows, { name: "", value: "" }])}
        >
          <Plus aria-hidden className="size-3" />
          {t("quality:plans.guide.addParameter")}
        </Button>
      )}
    </fieldset>
  );
}

function CharacteristicEditor({
  workspaceId,
  index,
  draft,
  count,
  problem,
  onChange,
  onMove,
  onRemove,
}: {
  workspaceId: string;
  index: number;
  draft: Draft;
  count: number;
  problem: string | null;
  onChange: (patch: Partial<Draft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  const base = useId();
  const id = (field: string) => `${base}-${field}`;
  const gauges = useGauges(workspaceId, {});
  const gaugeTypes = useGaugeTypes(workspaceId).data?.types ?? [];
  // Gauges of the characteristic's gauge type come first.
  const wantedType = draft.gaugeKind.trim().toLowerCase();
  const ofType = (gauge: { gaugeType: { name: string } | null }) =>
    Boolean(wantedType) && gauge.gaugeType?.name.toLowerCase() === wantedType;
  const gaugeRows = [...(gauges.data?.gauges ?? [])].sort(
    (a, b) => Number(ofType(b)) - Number(ofType(a)),
  );
  const chosenGauge = gaugeRows.find(
    (gauge) => gauge.registerItemId === draft.gaugeId,
  );
  const choices = choiceList(draft.choices);
  const field = (
    key: keyof Draft,
    label: string,
    props: {
      inputMode?: "decimal" | "numeric";
      maxLength?: number;
      list?: string;
    } = {},
  ) => (
    <div className="space-y-1">
      <Label htmlFor={id(key)} className="text-xs">
        {label}
      </Label>
      <Input
        id={id(key)}
        value={String(draft[key] ?? "")}
        inputMode={props.inputMode}
        maxLength={props.maxLength ?? 100}
        list={props.list}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
    </div>
  );

  return (
    <li
      aria-label={t("quality:plans.characteristicN", { n: index + 1 })}
      className="rounded-md border border-border bg-card p-3"
    >
      <div className="mb-2 flex items-center gap-1">
        <span className="text-muted-foreground text-xs tabular-nums">
          {index + 1}.
        </span>
        <span className="me-auto inline-flex">
          {draft.balloon && (
            <BalloonLink workspaceId={workspaceId} {...draft.balloon} />
          )}
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("quality:plans.moveUp")}
          disabled={index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("quality:plans.moveDown")}
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("quality:plans.removeCharacteristic")}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          {field("name", t("quality:plans.fields.characteristic"), {
            maxLength: 200,
          })}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("kind")} className="text-xs">
            {t("quality:plans.fields.kind")}
          </Label>
          <Select
            value={draft.kind}
            onValueChange={(next) =>
              next && onChange({ kind: next as CharacteristicKind })
            }
          >
            <SelectTrigger id={id("kind")} className="w-full">
              <SelectValue>{labels.kind[draft.kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {CHARACTERISTIC_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {labels.kind[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-end gap-2 pb-1.5">
          <Switch
            id={id("critical")}
            checked={draft.critical}
            onCheckedChange={(checked) => onChange({ critical: checked })}
          />
          <Label htmlFor={id("critical")} className="font-normal text-xs">
            {t("quality:plans.fields.critical")}
          </Label>
        </div>
        {draft.kind === "number" && (
          <>
            {field("lowerLimit", t("quality:plans.fields.lowerLimit"), {
              inputMode: "decimal",
            })}
            {field("nominal", t("quality:plans.fields.nominal"), {
              inputMode: "decimal",
            })}
            {field("upperLimit", t("quality:plans.fields.upperLimit"), {
              inputMode: "decimal",
            })}
            {field("unit", t("quality:plans.fields.unit"), { maxLength: 40 })}
          </>
        )}
        {draft.kind === "choice" && (
          <>
            <div className="sm:col-span-2">
              {field("choices", t("quality:plans.fields.choices"), {
                maxLength: 2000,
              })}
            </div>
            <fieldset className="space-y-1 sm:col-span-2">
              <legend className="text-xs">
                {t("quality:plans.fields.acceptedChoices")}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {choices.length === 0 ? (
                  <span className="text-muted-foreground text-xs">
                    {t("quality:plans.choicesFirst")}
                  </span>
                ) : (
                  choices.map((choice) => {
                    const on = draft.acceptedChoices.includes(choice);
                    return (
                      <Button
                        key={choice}
                        size="xs"
                        variant={on ? "default" : "outline"}
                        aria-pressed={on}
                        onClick={() =>
                          onChange({
                            acceptedChoices: on
                              ? draft.acceptedChoices.filter(
                                  (c) => c !== choice,
                                )
                              : [...draft.acceptedChoices, choice],
                          })
                        }
                      >
                        {choice}
                      </Button>
                    );
                  })
                )}
              </div>
            </fieldset>
          </>
        )}
        {field("method", t("quality:plans.fields.method"), { maxLength: 500 })}
        {field("gaugeKind", t("quality:plans.fields.gaugeKind"), {
          list: gaugeTypes.length > 0 ? id("gauge-types") : undefined,
        })}
        {gaugeTypes.length > 0 && (
          <datalist id={id("gauge-types")}>
            {gaugeTypes.map((type) => (
              <option key={type.id} value={type.name} />
            ))}
          </datalist>
        )}
        <div className="space-y-1">
          <Label htmlFor={id("gauge")} className="text-xs">
            {t("quality:plans.fields.gauge")}
          </Label>
          <Select
            value={draft.gaugeId ?? ""}
            onValueChange={(next) =>
              onChange({ gaugeId: next ? String(next) : null })
            }
          >
            <SelectTrigger id={id("gauge")} className="w-full">
              <SelectValue>
                {chosenGauge
                  ? `${chosenGauge.number} · ${chosenGauge.name}`
                  : t("quality:plans.anyGauge")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">{t("quality:plans.anyGauge")}</SelectItem>
              {gaugeRows.map((gauge) => (
                <SelectItem
                  key={gauge.registerItemId}
                  value={gauge.registerItemId}
                >
                  {gauge.number} · {gauge.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("frequency")} className="text-xs">
            {t("quality:plans.fields.frequency")}
          </Label>
          <Select
            value={draft.frequency}
            onValueChange={(next) =>
              next && onChange({ frequency: next as Frequency })
            }
          >
            <SelectTrigger id={id("frequency")} className="w-full">
              <SelectValue>{labels.frequency[draft.frequency]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {FREQUENCIES.map((value) => (
                <SelectItem key={value} value={value}>
                  {labels.frequency[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {draft.frequency === "every_nth_lot" &&
          field("frequencyN", t("quality:plans.fields.frequencyN"), {
            inputMode: "numeric",
          })}
        <div className="space-y-1 sm:col-span-2 lg:col-span-4">
          <Label htmlFor={id("reactionPlan")} className="text-xs">
            {t("quality:plans.fields.reactionPlan")}
          </Label>
          <Textarea
            id={id("reactionPlan")}
            rows={2}
            maxLength={1000}
            value={draft.reactionPlan}
            onChange={(event) => onChange({ reactionPlan: event.target.value })}
          />
        </div>
      </div>
      {problem && (
        <p className="mt-2 text-destructive-foreground text-xs">{t(problem)}</p>
      )}
    </li>
  );
}
