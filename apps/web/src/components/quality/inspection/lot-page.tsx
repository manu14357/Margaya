import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  RotateCcw,
  Save,
  ScanLine,
  ShieldAlert,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { BalloonMark } from "@/components/drawing/balloon-mark";
import { ReadingDrawing } from "@/components/drawing/reading-drawing";
import PageTitle from "@/components/page-title";
import {
  DownloadPdfButton,
  useRecordPdfDownload,
} from "@/components/pdf/download-pdf-button";
import { WorkOrderStatusBadge } from "@/components/production/status";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { useInlineSignature } from "@/components/signatures/signature-fields";
import { useSignatureStep } from "@/components/signatures/use-signature-step";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  LotCharacteristic,
  LotDetail,
  ReadingInput,
} from "@/fetchers/quality/inspection";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import {
  useCancelLot,
  useDecideLot,
  useInspectionLot,
  useLabelSample,
  useOpenLotIssue,
  useRecordReadings,
  useReviewLot,
} from "@/hooks/queries/quality/use-inspection";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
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
} from "../quality-ui";
import {
  limitsText,
  lotStatusVariant,
  OPEN_LOT_STATUSES,
  readingResult,
  useInspectionLabels,
} from "./inspection-labels";
import { cellKey, emptyPassFailCells, readingOf, toNumber } from "./lot-cells";
import { PlanGuide } from "./plan-guide";

const PAGE = 50;

export default function InspectionLotPage({
  workspaceId,
  lotId,
}: {
  workspaceId: string;
  lotId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <LotContent workspaceId={workspaceId} lotId={lotId} />
    </AppGate>
  );
}

function LotContent({
  workspaceId,
  lotId,
}: {
  workspaceId: string;
  lotId: string;
}) {
  const { t } = useTranslation();
  const lot = useInspectionLot(workspaceId, lotId);
  const back = (
    <TopBarBack
      label={t("quality:lots.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab: "inspections" }}
        />
      }
    />
  );
  if (lot.data) {
    return (
      <LotView
        key={lot.data.id}
        workspaceId={workspaceId}
        lot={lot.data}
        back={back}
      />
    );
  }
  const status = lot.error instanceof HttpError ? lot.error.status : 0;
  return (
    <>
      <PageTitle title={t("quality:title")} />
      <WorkspaceLayout title={t("quality:title")} back={back}>
        {lot.isPending ? (
          <RecordPageSkeleton />
        ) : status === 404 || status === 403 ? (
          <QualityEmpty
            icon={<ClipboardCheck aria-hidden />}
            title={
              status === 404
                ? t("quality:lots.notFoundTitle")
                : t("quality:noAccess.title")
            }
            description={
              status === 404
                ? t("quality:lots.notFoundDescription")
                : t("quality:noAccess.description")
            }
          />
        ) : (
          <QualityLoadError onRetry={() => void lot.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function LotView({
  workspaceId,
  lot,
  back,
}: {
  workspaceId: string;
  lot: LotDetail;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const labels = useInspectionLabels();
  const historyFields: Record<string, string> = {
    plan: t("quality:lots.fields.plan"),
    source: t("quality:lots.fields.source"),
    sampleSize: t("quality:lots.fields.sampleSize"),
    severity: t("quality:lots.fields.severity"),
  };
  const {
    canCreateQualityIssues,
    canUpdateQualityIssues,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const open = OPEN_LOT_STATUSES.includes(lot.status);
  const recording =
    !isCheckingPermissions &&
    canCreateQualityIssues() &&
    (lot.status === "pending" || lot.status === "in_progress");
  const deciding =
    !isCheckingPermissions &&
    canUpdateQualityIssues() &&
    (lot.status === "pending" || lot.status === "in_progress");
  const [cancelling, setCancelling] = useState(false);
  const [raising, setRaising] = useState(false);
  const [dirty, setDirty] = useState(false);
  const cancel = useCancelLot(workspaceId, lot.id);
  // The toolbar button hides on phones; this one takes its place there.
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: "inspection_lot",
    recordId: lot.id,
    document: "report",
  });

  const headerActions = (
    <>
      <DownloadPdfButton
        workspaceId={workspaceId}
        recordType="inspection_lot"
        recordId={lot.id}
        document="report"
      />
      <Button
        size="icon-xs"
        variant="outline"
        className="sm:hidden"
        aria-label={pdf.label}
        loading={pdf.busy}
        onClick={() => void pdf.download()}
      >
        <FileDown aria-hidden />
      </Button>
      {lot.source === "manual" && open && deciding && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1"
          aria-label={t("quality:lots.cancel")}
          onClick={() => setCancelling(true)}
        >
          <Ban aria-hidden className="size-3" />
          <TopBarLabel className="hidden md:inline">
            {t("quality:lots.cancel")}
          </TopBarLabel>
        </Button>
      )}
    </>
  );

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const status = changes.status as { to?: string } | undefined;
    const proposed =
      changes.proposedResult === "rejected" ? "rejected" : "accepted";
    switch (action) {
      case "decided":
        return status?.to === "in_review"
          ? t("quality:lots.history.proposed", {
              result: labels.lotStatus[proposed],
            })
          : t("quality:lots.history.decided", {
              result:
                labels.lotStatus[
                  status?.to === "rejected" ? "rejected" : "accepted"
                ],
            });
      case "sample_labelled": {
        const sample = Number(changes.sampleIndex) || 0;
        return typeof changes.label === "string" && changes.label
          ? t("quality:lots.history.sampleLabelled", {
              sample,
              label: changes.label,
            })
          : t("quality:lots.history.sampleUnlabelled", { sample });
      }
      case "review_approved":
        return t("quality:lots.history.approved");
      case "review_sent_back":
        return t("quality:lots.history.sentBack");
      case "cancelled":
        return t("quality:lots.history.cancelled");
      case "issue_opened":
        return t("quality:lots.history.issueOpened");
      default:
        return null;
    }
  };
  const title = lot.item
    ? `${lot.item.number} · ${lot.item.name}`
    : (lot.plan?.name ?? lot.number);

  return (
    <>
      <PageTitle title={`${lot.number} · ${title}`} />
      <WorkspaceLayout
        title={lot.number}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          <header className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-muted-foreground text-xs">
                {lot.number}
              </span>
              <Badge variant={lotStatusVariant(lot.status)}>
                {labels.lotStatus[lot.status]}
              </Badge>
              <span className="text-muted-foreground text-xs">
                {labels.source[lot.source]}
              </span>
              {lot.severity !== "normal" && (
                <Badge
                  variant={lot.severity === "tightened" ? "warning" : "info"}
                >
                  {labels.severity[lot.severity]}
                </Badge>
              )}
            </div>
            <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
              {title}
            </h1>
            <MetaLine
              parts={[
                lot.plan
                  ? `${lot.plan.number} · ${t("quality:plans.revisionShort", { revision: lot.plan.revision })}`
                  : null,
                lot.supplier?.name,
                lot.operation?.name,
                lot.reference,
              ]}
            />
          </header>

          <VerdictBanner lot={lot} dirty={dirty} />

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="order-2 flex min-w-0 flex-col gap-6 lg:order-1">
              {/* Test fixtures and older servers may leave it out. */}
              <PlanGuide
                id="lot-guide"
                text={lot.planGuide?.text ?? null}
                parameters={lot.planGuide?.parameters ?? []}
              />
              <ReadingsGrid
                workspaceId={workspaceId}
                lot={lot}
                editable={recording}
                onDirtyChange={setDirty}
              />
              {deciding && (
                <DecideSection
                  workspaceId={workspaceId}
                  lot={lot}
                  dirty={dirty}
                />
              )}
              {lot.status === "in_review" && (
                <ReviewSection workspaceId={workspaceId} lot={lot} />
              )}
              {(lot.status === "accepted" || lot.status === "rejected") && (
                <OutcomeSection
                  workspaceId={workspaceId}
                  lot={lot}
                  onRaise={() => setRaising(true)}
                  mayRaise={!isCheckingPermissions && canCreateQualityIssues()}
                />
              )}
              <RecordSignatures
                workspaceId={workspaceId}
                recordType="inspection_lot"
                recordId={lot.id}
              />
              <RecordHistory
                workspaceId={workspaceId}
                recordType="inspection_lot"
                recordId={lot.id}
                describeAction={describeAction}
                describeField={(field) => historyFields[field] ?? null}
                describeValue={(field, value) => {
                  const words: Record<string, string> | undefined =
                    field === "status"
                      ? labels.lotStatus
                      : field === "source"
                        ? labels.source
                        : field === "severity"
                          ? labels.severity
                          : undefined;
                  return words?.[value] ?? null;
                }}
              />
            </div>
            <div className="order-1 lg:order-2">
              <PropertyPanel title={t("quality:plans.sections.properties")}>
                {lot.plan && (
                  <PropertyRow label={t("quality:lots.fields.plan")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
                      params={{ workspaceId, planId: lot.plan.id }}
                      className="break-words text-primary hover:underline"
                    >
                      {lot.plan.number} · {lot.plan.name}
                    </Link>
                  </PropertyRow>
                )}
                {lot.item && (
                  <PropertyRow label={t("quality:lots.fields.item")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/quality/control-plans/$itemId"
                      params={{ workspaceId, itemId: lot.item.id }}
                      className="break-words text-primary hover:underline"
                    >
                      {lot.item.number} · {lot.item.name}
                    </Link>
                  </PropertyRow>
                )}
                {lot.document && (
                  <PropertyRow label={t("quality:lots.fields.receipt")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                      params={{ workspaceId, documentId: lot.document.id }}
                      className="text-primary hover:underline"
                    >
                      {lot.document.number}
                    </Link>
                  </PropertyRow>
                )}
                {lot.workOrder && (
                  <PropertyRow label={t("quality:lots.fields.workOrder")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                      params={{ workspaceId, orderId: lot.workOrder.id }}
                      className="text-primary hover:underline"
                    >
                      {lot.workOrder.number}
                    </Link>
                    <WorkOrderStatusBadge status={lot.workOrder.status} />
                    {lot.operation && (
                      <span className="block text-muted-foreground text-xs">
                        {lot.operation.position}. {lot.operation.name}
                      </span>
                    )}
                  </PropertyRow>
                )}
                <PropertyRow label={t("quality:lots.fields.lotSize")}>
                  <span className="tabular-nums">
                    {Number(lot.lotSize).toLocaleString(i18n.language)}
                  </span>
                </PropertyRow>
                <PropertyRow label={t("quality:lots.fields.sampleSize")}>
                  <span className="tabular-nums">{lot.sampleSize}</span>
                  {lot.codeLetter && (
                    <span className="ms-1 text-muted-foreground text-xs">
                      {t("quality:lots.codeLetter", { letter: lot.codeLetter })}
                    </span>
                  )}
                </PropertyRow>
                <PropertyRow label={t("quality:lots.fields.acceptReject")}>
                  <span className="tabular-nums">
                    {t("quality:lots.acRe", {
                      ac: lot.acceptNumber,
                      re: lot.rejectNumber,
                    })}
                  </span>
                </PropertyRow>
                <PropertyRow label={t("quality:lots.fields.review")}>
                  {lot.reviewRequired
                    ? t("quality:lots.reviewRequired")
                    : t("quality:lots.reviewNotRequired")}
                </PropertyRow>
                {lot.qualityIssueId && (
                  <PropertyRow label={t("quality:lots.fields.issue")}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
                      params={{ workspaceId, issueId: lot.qualityIssueId }}
                      className="text-primary hover:underline"
                    >
                      {t("quality:lots.openIssueLink")}
                    </Link>
                  </PropertyRow>
                )}
                <PropertyRow label={t("quality:lots.fields.created")}>
                  {shortDate(lot.createdAt, i18n.language)}
                  {lot.createdBy && (
                    <span className="block text-muted-foreground text-xs">
                      {lot.createdBy.name}
                    </span>
                  )}
                </PropertyRow>
              </PropertyPanel>
            </div>
          </div>
        </div>
      </WorkspaceLayout>
      <CancelLotDialog
        open={cancelling}
        onOpenChange={setCancelling}
        pending={cancel.isPending}
        onConfirm={(reason) =>
          cancel.mutate(reason, {
            onSuccess: () => {
              setCancelling(false);
              toast.success(t("quality:lots.toast.cancelled"));
            },
            onError: (caught) =>
              toast.error(errorText(caught, t("quality:toast.saveError"))),
          })
        }
      />
      <RaiseIssueDialog
        workspaceId={workspaceId}
        lot={lot}
        open={raising}
        onOpenChange={setRaising}
      />
    </>
  );
}

/** What the readings say so far, or how the lot ended. */
function VerdictBanner({ lot, dirty }: { lot: LotDetail; dirty: boolean }) {
  const { t } = useTranslation();
  const { verdict } = lot;
  const recorded = verdict.tallies.reduce((sum, row) => sum + row.recorded, 0);
  const total = verdict.tallies.reduce((sum, row) => sum + row.samples, 0);
  const names = new Map(lot.characteristics.map((row) => [row.id, row.name]));
  const rejectedBy = verdict.rejectedBy
    .map((id) => names.get(id))
    .filter(Boolean)
    .join(", ");

  let tone: "info" | "success" | "error" | "warning" = "info";
  let icon = <ClipboardCheck aria-hidden className="size-4 shrink-0" />;
  let text: string;
  if (lot.status === "accepted") {
    tone = "success";
    icon = <CheckCircle2 aria-hidden className="size-4 shrink-0" />;
    text = t("quality:lots.verdict.accepted");
  } else if (lot.status === "rejected") {
    tone = "error";
    icon = <XCircle aria-hidden className="size-4 shrink-0" />;
    text = t("quality:lots.verdict.rejected");
  } else if (lot.status === "cancelled") {
    tone = "warning";
    icon = <Ban aria-hidden className="size-4 shrink-0" />;
    text = t("quality:lots.verdict.cancelled");
  } else if (lot.status === "in_review") {
    tone = "warning";
    icon = <ShieldAlert aria-hidden className="size-4 shrink-0" />;
    text =
      lot.proposedResult === "rejected"
        ? t("quality:lots.verdict.reviewReject")
        : t("quality:lots.verdict.reviewAccept");
  } else if (verdict.rejectedBy.length > 0) {
    tone = "error";
    icon = <TriangleAlert aria-hidden className="size-4 shrink-0" />;
    text = t("quality:lots.verdict.failing", { names: rejectedBy });
  } else if (verdict.complete) {
    tone = "success";
    icon = <CheckCircle2 aria-hidden className="size-4 shrink-0" />;
    text = t("quality:lots.verdict.passing");
  } else {
    text = t("quality:lots.verdict.progress", { recorded, total });
  }
  const tones = {
    info: "border-border bg-muted/40 text-foreground",
    success: "border-success/40 bg-success/8 text-foreground",
    error: "border-destructive/40 bg-destructive/8 text-foreground",
    warning: "border-warning/40 bg-warning/8 text-foreground",
  };
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
        tones[tone],
      )}
    >
      {icon}
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">{text}</p>
        {dirty && (
          <p className="text-muted-foreground text-xs">
            {t("quality:lots.verdict.unsaved")}
          </p>
        )}
      </div>
    </div>
  );
}

/** Samples down, characteristics across; Enter and the arrows move. */
export function ReadingsGrid({
  workspaceId,
  lot,
  editable,
  onDirtyChange,
  floor = false,
}: {
  workspaceId: string;
  lot: LotDetail;
  editable: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /**
   * At an operation on the shop floor, also on a shared device: each
   * characteristic's own gauge, and no gauge list or drawing (office reads).
   */
  floor?: boolean;
}) {
  const { t } = useTranslation();
  const base = useId();
  const columns = useMemo(
    () => lot.characteristics.filter((row) => row.samples > 0),
    [lot.characteristics],
  );
  const rows = Math.max(0, ...columns.map((row) => row.samples));
  const [shown, setShown] = useState(Math.min(rows, PAGE));
  const saved = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of lot.measurements) {
      const rule = columns.find((column) => column.id === row.characteristicId);
      if (!rule) continue;
      const text =
        rule.kind === "number"
          ? row.numberValue === null
            ? ""
            : String(row.numberValue)
          : rule.kind === "pass_fail"
            ? (row.result ?? "")
            : (row.choiceValue ?? "");
      map.set(cellKey(row.characteristicId, row.sampleIndex), text);
    }
    return map;
  }, [lot.measurements, columns]);
  const gaugeOf = useMemo(() => {
    const map = new Map<string, Measurement>();
    for (const row of lot.measurements) {
      map.set(cellKey(row.characteristicId, row.sampleIndex), row);
    }
    return map;
  }, [lot.measurements]);
  // Only the cells typed in here. Every other cell shows what is saved, so
  // readings a second inspector saves appear and typed ones stay.
  const [typed, setTyped] = useState<Map<string, string>>(() => new Map());
  // Set once: another inspector's gauge never replaces the one shown here.
  const [columnGauge, setColumnGauge] = useState<Record<string, string | null>>(
    () =>
      Object.fromEntries(
        columns.map((column) => [
          column.id,
          lot.measurements.find(
            (row) => row.characteristicId === column.id && row.gauge,
          )?.gauge?.id ??
            column.gauge?.id ??
            null,
        ]),
      ),
  );
  const gaugeFor = (column: LotCharacteristic): string | null => {
    const chosen = columnGauge[column.id];
    return chosen === undefined ? (column.gauge?.id ?? null) : chosen;
  };
  const changed = editable
    ? [...typed].filter(([key, value]) => (saved.get(key) ?? "") !== value)
    : [];
  const dirty = changed.length > 0;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // The characteristic last typed in or tapped, for its place on the drawing.
  const [about, setAbout] = useState<string | null>(null);
  const drawn = columns.filter((column) => column.drawingId);
  const reading = drawn.find((column) => column.id === about) ?? drawn[0];

  const gauges = useGauges(workspaceId, {}, editable && !floor);
  const gaugeRows = gauges.data?.gauges ?? [];
  const record = useRecordReadings(workspaceId, lot.id);
  const preflight = usePreflight();
  const describe = useGaugeProblem();
  const scan = useLabelSample(workspaceId, lot.id);
  const [code, setCode] = useState("");
  const labels = lot.sampleLabels ?? {};
  const cellValue = (key: string) => typed.get(key) ?? saved.get(key) ?? "";
  const emptyPassFail = editable ? emptyPassFailCells(columns, cellValue) : [];

  const passAllEmpty = () => {
    setTyped((current) => {
      const cells = new Map(current);
      for (const key of emptyPassFail) cells.set(key, "pass");
      return cells;
    });
    toast.success(
      t("quality:lots.passAll.done", { count: emptyPassFail.length }),
    );
  };

  // A scanned piece goes to its sample, or the first sample without one;
  // its first cell gets the focus so the readings follow the scan.
  const submitScan = async (event: React.FormEvent) => {
    event.preventDefault();
    const label = code.trim();
    if (!label) return;
    try {
      const result = await scan.mutateAsync({ label });
      setCode("");
      setShown((current) => Math.max(current, result.sampleIndex));
      if (!result.added) {
        toast.info(
          t("quality:lots.scan.again", {
            label,
            sample: result.sampleIndex,
          }),
        );
      }
      window.setTimeout(() => focusCell(0, result.sampleIndex), 50);
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  const invalid = changed.some(([key, value]) => {
    const rule = columns.find((column) => key.startsWith(`${column.id}|`));
    return rule?.kind === "number" && Number.isNaN(toNumber(value));
  });

  const save = async () => {
    const readings: ReadingInput[] = changed.map(([key, value]) => {
      const [characteristicId, sample] = key.split("|");
      const rule = columns.find((column) => column.id === characteristicId);
      const gaugeId = value && rule ? gaugeFor(rule) : null;
      return {
        characteristicId,
        sampleIndex: Number(sample),
        ...readingOf(rule?.kind ?? "number", value),
        ...(gaugeId ? { gaugeId } : {}),
      };
    });
    try {
      await preflight.run(async (acknowledgedWarnings) => {
        const result = await record.mutateAsync({
          readings,
          ...(acknowledgedWarnings.length ? { acknowledgedWarnings } : {}),
        });
        // A cell typed in again while it was saving stays unsaved.
        setTyped((current) => {
          const next = new Map(current);
          for (const [key, value] of changed) {
            if (next.get(key) === value) next.delete(key);
          }
          return next;
        });
        return result;
      });
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  const focusCell = (column: number, row: number) => {
    const target = document.getElementById(`${base}-${column}-${row}`);
    if (target instanceof HTMLElement) target.focus();
  };
  const onKey =
    (column: number, row: number, kind: LotCharacteristic["kind"]) =>
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          if (dirty && !invalid) void save();
          return;
        }
        focusCell(column, event.shiftKey ? row - 1 : row + 1);
      } else if (kind === "number" && event.key === "ArrowDown") {
        event.preventDefault();
        focusCell(column, row + 1);
      } else if (kind === "number" && event.key === "ArrowUp") {
        event.preventDefault();
        focusCell(column, row - 1);
      }
    };

  if (columns.length === 0) {
    return (
      <QualitySection
        id="lot-readings"
        title={t("quality:lots.sections.readings")}
      >
        <p className="rounded-md border border-dashed px-3 py-6 text-center text-muted-foreground text-sm">
          {t("quality:lots.nothingDue")}
        </p>
      </QualitySection>
    );
  }

  return (
    <QualitySection
      id="lot-readings"
      title={t("quality:lots.sections.readings")}
      actions={
        editable ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {emptyPassFail.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                onClick={passAllEmpty}
                title={t("quality:lots.passAll.hint")}
              >
                <CheckCheck aria-hidden className="size-3.5" />
                {t("quality:lots.passAll.action", {
                  count: emptyPassFail.length,
                })}
              </Button>
            )}
            <Button
              size="sm"
              className="gap-1"
              disabled={!dirty || invalid}
              loading={record.isPending || preflight.pending}
              onClick={() => void save()}
            >
              <Save aria-hidden className="size-3.5" />
              {t("quality:lots.saveReadings")}
            </Button>
          </div>
        ) : undefined
      }
    >
      {editable && (
        <p className="mb-2 text-muted-foreground text-xs">
          {t("quality:lots.gridHint")}
        </p>
      )}
      {editable && (
        <form
          onSubmit={submitScan}
          aria-label={t("quality:lots.scan.title")}
          className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2"
        >
          <label
            htmlFor={`${base}-scan`}
            className="flex items-center gap-1 font-medium text-xs"
          >
            <ScanLine aria-hidden className="size-3.5" />
            {t("quality:lots.scan.label")}
          </label>
          <div className="flex min-w-0 flex-1 gap-2">
            <Input
              id={`${base}-scan`}
              value={code}
              autoComplete="off"
              onChange={(event) => setCode(event.target.value)}
              placeholder={t("quality:lots.scan.placeholder")}
              className="h-8 min-w-0 flex-1 sm:max-w-72"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              loading={scan.isPending}
              disabled={!code.trim()}
            >
              {t("quality:lots.scan.submit")}
            </Button>
          </div>
        </form>
      )}
      {!floor && reading?.drawingId && (
        <ReadingDrawing
          workspaceId={workspaceId}
          check={{
            key: reading.key,
            name: reading.name,
            drawingId: reading.drawingId,
            balloonNumber: reading.balloonNumber,
          }}
        />
      )}
      <div className="overflow-x-auto rounded-md border border-border bg-card">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead className="bg-muted/40">
            <tr>
              <th
                scope="col"
                className="sticky start-0 z-10 w-12 border-b bg-muted px-2 py-2 text-start font-medium text-muted-foreground text-xs"
              >
                {t("quality:lots.sample")}
              </th>
              {columns.map((column) => {
                const tally = lot.verdict.tallies.find(
                  (row) => row.id === column.id,
                );
                return (
                  <th
                    key={column.id}
                    scope="col"
                    className="min-w-36 border-b border-s px-2 py-2 text-start align-top font-normal"
                  >
                    <span className="flex items-center gap-1 font-medium text-foreground text-xs">
                      {column.drawingId && column.balloonNumber !== null && (
                        <button
                          type="button"
                          aria-pressed={reading?.id === column.id}
                          aria-label={t(
                            "quality:drawings.reading.showBalloon",
                            {
                              number: column.balloonNumber,
                            },
                          )}
                          className="relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
                          onClick={() => setAbout(column.id)}
                        >
                          <BalloonMark
                            number={column.balloonNumber}
                            active={reading?.id === column.id}
                          />
                        </button>
                      )}
                      <span className="break-words">{column.name}</span>
                      {column.critical && (
                        <Badge variant="error" className="px-1 text-[10px]">
                          {t("quality:plans.fields.critical")}
                        </Badge>
                      )}
                    </span>
                    <span className="block text-muted-foreground text-xs">
                      {column.kind === "number"
                        ? limitsText(
                            column.lowerLimit,
                            column.upperLimit,
                            column.unit,
                          )
                        : column.kind === "choice"
                          ? t("quality:lots.accepted", {
                              choices: column.acceptedChoices.join(", "),
                            })
                          : t("quality:lots.passFail")}
                    </span>
                    {tally && (
                      <span className="block text-muted-foreground text-xs tabular-nums">
                        {t("quality:lots.tally", {
                          recorded: tally.recorded,
                          samples: tally.samples,
                          failed: tally.failed,
                        })}
                      </span>
                    )}
                    {editable && gaugeRows.length > 0 && (
                      <GaugeSelect
                        label={t("quality:lots.gaugeFor", {
                          name: column.name,
                        })}
                        value={gaugeFor(column)}
                        gauges={gaugeRows}
                        onChange={(next) =>
                          setColumnGauge((current) => ({
                            ...current,
                            [column.id]: next,
                          }))
                        }
                      />
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: shown }, (_, index) => index + 1).map(
              (row) => (
                <tr key={row} className="border-b last:border-b-0">
                  <th
                    scope="row"
                    className="sticky start-0 z-10 bg-card px-2 py-1 text-start font-normal text-muted-foreground text-xs tabular-nums"
                  >
                    {row}
                    {labels[String(row)] && (
                      <span className="block max-w-28 truncate font-medium text-[11px] text-foreground">
                        <span className="sr-only">
                          {t("quality:lots.scan.pieceLabel")}{" "}
                        </span>
                        {labels[String(row)]}
                      </span>
                    )}
                  </th>
                  {columns.map((column, columnIndex) => {
                    const key = cellKey(column.id, row);
                    if (row > column.samples) {
                      return (
                        <td
                          key={column.id}
                          className="border-s bg-muted/30 px-2 py-1 text-center text-muted-foreground text-xs"
                        >
                          <span aria-hidden>—</span>
                        </td>
                      );
                    }
                    const value =
                      (editable ? typed.get(key) : undefined) ??
                      saved.get(key) ??
                      "";
                    const result = readingResult(
                      column,
                      readingOf(column.kind, value),
                    );
                    const measurement = gaugeOf.get(key);
                    return (
                      <td
                        key={column.id}
                        className="border-s px-1.5 py-1"
                        onFocus={() => setAbout(column.id)}
                      >
                        <Cell
                          id={`${base}-${columnIndex}-${row}`}
                          column={column}
                          row={row}
                          value={value}
                          result={result}
                          editable={editable}
                          changed={(saved.get(key) ?? "") !== value}
                          title={
                            measurement
                              ? [
                                  measurement.recordedBy?.name,
                                  measurement.gauge
                                    ? `${measurement.gauge.number} · ${measurement.gauge.name}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : undefined
                          }
                          onChange={(next) =>
                            setTyped((current) => {
                              const cells = new Map(current);
                              if (next === (saved.get(key) ?? "")) {
                                cells.delete(key);
                              } else {
                                cells.set(key, next);
                              }
                              return cells;
                            })
                          }
                          onKeyDown={onKey(columnIndex, row, column.kind)}
                        />
                      </td>
                    );
                  })}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {shown < rows && (
        <div className="mt-2 flex justify-center">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setShown((current) => Math.min(rows, current + PAGE))
            }
          >
            {t("quality:lots.showMoreSamples", {
              count: Math.min(PAGE, rows - shown),
            })}
          </Button>
        </div>
      )}
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </QualitySection>
  );
}

type Measurement = LotDetail["measurements"][number];
type GaugeRow = NonNullable<
  ReturnType<typeof useGauges>["data"]
>["gauges"][number];

function GaugeSelect({
  label,
  value,
  gauges,
  onChange,
}: {
  label: string;
  value: string | null;
  gauges: GaugeRow[];
  onChange: (next: string | null) => void;
}) {
  const { t } = useTranslation();
  const chosen = gauges.find((gauge) => gauge.registerItemId === value);
  return (
    <Select
      value={value ?? ""}
      onValueChange={(next) => onChange(next ? String(next) : null)}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className="mt-1 h-7 w-full text-xs"
      >
        <SelectValue>
          {chosen
            ? `${chosen.number} · ${chosen.name}`
            : t("quality:lots.noGauge")}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="">{t("quality:lots.noGauge")}</SelectItem>
        {gauges.map((gauge) => (
          <SelectItem key={gauge.registerItemId} value={gauge.registerItemId}>
            {gauge.number} · {gauge.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const cellClass =
  "h-8 w-full min-w-28 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-70";

function Cell({
  id,
  column,
  row,
  value,
  result,
  editable,
  changed,
  title,
  onChange,
  onKeyDown,
}: {
  id: string;
  column: LotCharacteristic;
  row: number;
  value: string;
  result: "pass" | "fail" | null;
  editable: boolean;
  changed: boolean;
  title?: string;
  onChange: (next: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const label = t("quality:lots.cellLabel", { name: column.name, sample: row });
  const failed = result === "fail";
  const bad = column.kind === "number" && Number.isNaN(toNumber(value));
  const border = cn(
    bad || failed ? "border-destructive" : "border-input",
    changed && "bg-accent/40",
  );
  if (!editable) {
    return (
      <span
        title={title}
        className={cn(
          "flex min-h-8 items-center gap-1 px-1 tabular-nums",
          failed && "font-medium text-destructive",
        )}
      >
        {failed && <XCircle aria-hidden className="size-3.5 shrink-0" />}
        {value
          ? column.kind === "pass_fail"
            ? value === "pass"
              ? t("quality:lots.pass")
              : t("quality:lots.fail")
            : value
          : "·"}
        {failed && <span className="sr-only">{t("quality:lots.fail")}</span>}
      </span>
    );
  }
  const mark = failed && (
    <XCircle
      aria-hidden
      className="pointer-events-none absolute end-1.5 top-1/2 size-3.5 -translate-y-1/2 text-destructive"
    />
  );
  if (column.kind === "number") {
    return (
      <span className="relative block" title={title}>
        <input
          id={id}
          aria-label={label}
          aria-invalid={bad || failed || undefined}
          inputMode="decimal"
          autoComplete="off"
          className={cn(cellClass, border, "pe-6 tabular-nums")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {mark}
      </span>
    );
  }
  const options =
    column.kind === "pass_fail"
      ? [
          { value: "pass", label: t("quality:lots.pass") },
          { value: "fail", label: t("quality:lots.fail") },
        ]
      : column.choices.map((choice) => ({ value: choice, label: choice }));
  return (
    <span className="relative block" title={title}>
      <select
        id={id}
        aria-label={label}
        aria-invalid={failed || undefined}
        className={cn(cellClass, border, "pe-6")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      >
        <option value="">·</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {mark}
    </span>
  );
}

function useGaugeProblem() {
  const { t } = useTranslation();
  return (problem: PostingProblem): string => {
    switch (problem.code) {
      case "gauge_retired":
        return t("inspections:run.gaugeRetired");
      case "gauge_overdue":
        return t("inspections:run.gaugeOverdue");
      case "gauge_failed":
        return t("inspections:run.gaugeFailed");
      case "gauge_pending":
        return t("inspections:run.gaugePending");
      default:
        return problem.message;
    }
  };
}

/** The toast after a decision or an approval. */
function useSettledToast() {
  const { t } = useTranslation();
  return (lot: LotDetail) => {
    if (lot.status === "in_review") {
      toast.success(t("quality:lots.toast.sentToReview"));
    } else if (lot.rejectTransfer) {
      toast.success(
        t("quality:lots.toast.movedToReject", {
          number: lot.rejectTransfer.number,
        }),
      );
    } else {
      toast.success(
        lot.status === "accepted"
          ? t("quality:lots.toast.accepted")
          : t("quality:lots.toast.rejected"),
      );
    }
  };
}

function DecideSection({
  workspaceId,
  lot,
  dirty,
}: {
  workspaceId: string;
  lot: LotDetail;
  dirty: boolean;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const partId = useId();
  const [note, setNote] = useState("");
  const [partial, setPartial] = useState(false);
  const [part, setPart] = useState("");
  const decide = useDecideLot(workspaceId, lot.id);
  const preflight = usePreflight<LotDetail>();
  const signing = useInlineSignature(workspaceId, "inspection_decision", [
    "approved",
    "reviewed",
  ]);
  const settled = useSettledToast();
  const failing = lot.verdict.rejectedBy.length > 0;
  const partValid = partOfLot(part, lot.lotSize);
  const mayAccept =
    signing.ready &&
    (partial
      ? lot.verdict.complete && !dirty && partValid && note.trim().length > 0
      : lot.verdict.complete && !failing && !dirty);
  const mayReject =
    signing.ready && !partial && !dirty && (failing || note.trim().length > 0);

  const run = async (result: "accepted" | "rejected") => {
    try {
      const next = await preflight.run((acknowledgedWarnings) =>
        decide.mutateAsync({
          result,
          ...(partial && result === "accepted"
            ? { acceptedQuantity: part.trim() }
            : {}),
          note: note.trim() || null,
          ...(acknowledgedWarnings.length ? { acknowledgedWarnings } : {}),
          ...(signing.signature ? { signature: signing.signature } : {}),
        }),
      );
      if (next) {
        signing.reset();
        settled(next);
      }
    } catch (caught) {
      if (!signing.showError(caught)) {
        toast.error(errorText(caught, t("quality:toast.saveError")));
      }
    }
  };

  return (
    <QualitySection
      id="lot-decision"
      title={t("quality:lots.sections.decision")}
    >
      <div className="space-y-3 rounded-md border border-border bg-card p-3">
        {lot.reviewRequired && (
          <p className="text-muted-foreground text-xs">
            {t("quality:lots.decideReviewHint")}
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={noteId}>
            {t("quality:lots.fields.decisionNote")}
          </Label>
          <Textarea
            id={noteId}
            rows={2}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {/* A final lot is decided as a whole: its goods are freed together. */}
        {lot.source !== "final" && (
          <div className="space-y-2">
            <div className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
              <Checkbox
                id={`${partId}-toggle`}
                checked={partial}
                onCheckedChange={(checked) => setPartial(checked === true)}
              />
              <label htmlFor={`${partId}-toggle`} className="text-sm">
                {t("quality:lots.partial.toggle")}
              </label>
            </div>
            {partial && (
              <div className="space-y-1.5">
                <Label htmlFor={partId}>
                  {t("quality:lots.partial.accepted")}
                </Label>
                <Input
                  id={partId}
                  inputMode="decimal"
                  className="sm:max-w-40"
                  value={part}
                  onChange={(event) => setPart(event.target.value)}
                  aria-describedby={`${partId}-hint`}
                />
                <p
                  id={`${partId}-hint`}
                  className="text-muted-foreground text-xs"
                >
                  {partValid
                    ? t("quality:lots.partial.rest", {
                        rejected: restOfLot(part, lot.lotSize),
                        size: Number(lot.lotSize),
                      })
                    : t("quality:lots.partial.hint", {
                        size: Number(lot.lotSize),
                      })}
                </p>
              </div>
            )}
          </div>
        )}
        {dirty && (
          <p className="text-muted-foreground text-xs">
            {t("quality:lots.saveFirst")}
          </p>
        )}
        {partial && partValid && !note.trim() && (
          <p className="text-muted-foreground text-xs">
            {t("quality:lots.partial.needsNote")}
          </p>
        )}
        {!partial &&
          !dirty &&
          !failing &&
          !note.trim() &&
          !lot.verdict.complete && (
            <p className="text-muted-foreground text-xs">
              {t("quality:lots.rejectNeedsNote")}
            </p>
          )}
        {signing.fields}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            className="gap-1"
            disabled={!mayReject || decide.isPending}
            loading={
              decide.isPending && decide.variables?.result === "rejected"
            }
            onClick={() => void run("rejected")}
          >
            <XCircle aria-hidden className="size-4" />
            {t("quality:lots.reject")}
          </Button>
          <Button
            className="gap-1"
            disabled={!mayAccept || decide.isPending}
            loading={
              decide.isPending && decide.variables?.result === "accepted"
            }
            onClick={() => void run("accepted")}
          >
            <CheckCircle2 aria-hidden className="size-4" />
            {partial
              ? t("quality:lots.partial.accept")
              : t("quality:lots.accept")}
          </Button>
        </div>
      </div>
      <PreflightDialog {...preflight.dialogProps} />
    </QualitySection>
  );
}

/** A part of the lot: above zero and below its size. */
export function partOfLot(value: string, lotSize: string): boolean {
  const text = value.trim();
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text)) return false;
  const part = Number(text);
  return part > 0 && part < Number(lotSize);
}

/** What a partial acceptance rejects, rounded like the lot's quantities. */
export function restOfLot(value: string, lotSize: string): number {
  return Number((Number(lotSize) - Number(value.trim())).toFixed(6));
}

/** The quantities of a partly accepted lot, or null for a whole decision. */
function partOf(
  lot: Pick<LotDetail, "acceptedQuantity" | "rejectedQuantity" | "lotSize">,
) {
  if (!lot.acceptedQuantity || !lot.rejectedQuantity) return null;
  return {
    accepted: Number(lot.acceptedQuantity),
    size: Number(lot.lotSize),
    rejected: Number(lot.rejectedQuantity),
  };
}

function ReviewSection({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: LotDetail;
}) {
  const { t, i18n } = useTranslation();
  const noteId = useId();
  const { canUpdateQualityIssues, isCheckingPermissions } =
    useWorkspacePermission();
  const [note, setNote] = useState("");
  const review = useReviewLot(workspaceId, lot.id);
  const step = useSignatureStep(workspaceId, "inspection_review");
  const preflight = usePreflight<LotDetail>();
  const settled = useSettledToast();
  const mayAct = !isCheckingPermissions && canUpdateQualityIssues();

  const approve = async () => {
    try {
      const done: { lot?: LotDetail } = {};
      await step.run(["approved"], async (signature) => {
        done.lot = await preflight.run((acknowledgedWarnings) =>
          review.mutateAsync({
            approve: true,
            note: note.trim() || null,
            ...(signature ? { signature } : {}),
            ...(acknowledgedWarnings.length ? { acknowledgedWarnings } : {}),
          }),
        );
      });
      if (done.lot) settled(done.lot);
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };
  const sendBack = () =>
    review.mutate(
      { approve: false, note: note.trim() },
      {
        onSuccess: () => toast.success(t("quality:lots.toast.sentBack")),
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );

  return (
    <QualitySection id="lot-review" title={t("quality:lots.sections.review")}>
      <div className="space-y-3 rounded-md border border-border bg-card p-3">
        <p className="text-sm">
          {t("quality:lots.proposedBy", {
            result:
              lot.proposedResult === "rejected"
                ? t("quality:lots.status.rejected")
                : t("quality:lots.status.accepted"),
            name: lot.decidedBy?.name ?? "",
            date: lot.decidedAt ? shortDate(lot.decidedAt, i18n.language) : "",
          })}
        </p>
        {partOf(lot) && (
          <p className="font-medium text-sm">
            {t("quality:lots.partial.outcome", partOf(lot) ?? {})}
          </p>
        )}
        {lot.decisionNote && (
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2 py-1.5 text-sm">
            {lot.decisionNote}
          </p>
        )}
        {mayAct && lot.mayReview ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={noteId}>
                {t("quality:lots.fields.reviewNote")}
              </Label>
              <Textarea
                id={noteId}
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                className="gap-1"
                disabled={!note.trim() || review.isPending}
                onClick={sendBack}
              >
                <RotateCcw aria-hidden className="size-4" />
                {t("quality:lots.sendBack")}
              </Button>
              <Button
                className="gap-1"
                disabled={review.isPending || step.isLoading}
                loading={review.isPending && review.variables?.approve === true}
                onClick={() => void approve()}
              >
                <CheckCircle2 aria-hidden className="size-4" />
                {t("quality:lots.approve")}
              </Button>
            </div>
            {!note.trim() && (
              <p className="text-muted-foreground text-xs">
                {t("quality:lots.sendBackNeedsNote")}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground text-xs">
            {mayAct
              ? t("quality:lots.anotherReviewer")
              : t("quality:lots.reviewNoAccess")}
          </p>
        )}
      </div>
      {step.dialog}
      <PreflightDialog {...preflight.dialogProps} />
    </QualitySection>
  );
}

function OutcomeSection({
  workspaceId,
  lot,
  mayRaise,
  onRaise,
}: {
  workspaceId: string;
  lot: LotDetail;
  mayRaise: boolean;
  onRaise: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <QualitySection id="lot-outcome" title={t("quality:lots.sections.outcome")}>
      <div className="space-y-2 rounded-md border border-border bg-card p-3 text-sm">
        {lot.decidedBy ? (
          <p>
            {t("quality:lots.decidedBy", {
              name: lot.decidedBy.name,
              date: lot.decidedAt
                ? shortDate(lot.decidedAt, i18n.language)
                : "",
            })}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {t("quality:lots.nothingDue")}
          </p>
        )}
        {partOf(lot) && (
          <p className="font-medium">
            {t("quality:lots.partial.outcome", partOf(lot) ?? {})}
          </p>
        )}
        {lot.decisionNote && (
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2 py-1.5">
            {lot.decisionNote}
          </p>
        )}
        {lot.reviewedBy && (
          <p>
            {t("quality:lots.reviewedBy", {
              name: lot.reviewedBy.name,
              date: lot.reviewedAt
                ? shortDate(lot.reviewedAt, i18n.language)
                : "",
            })}
          </p>
        )}
        {lot.reviewNote && (
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2 py-1.5">
            {lot.reviewNote}
          </p>
        )}
        {(lot.status === "rejected" || lot.rejectedQuantity) &&
          (lot.qualityIssueId ? (
            <Link
              to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
              params={{ workspaceId, issueId: lot.qualityIssueId }}
              className="inline-block text-primary hover:underline"
            >
              {t("quality:lots.openIssueLink")}
            </Link>
          ) : (
            mayRaise && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <p className="text-muted-foreground text-xs">
                  {t("quality:lots.raiseHint")}
                </p>
                <Button size="sm" variant="outline" onClick={onRaise}>
                  {t("quality:lots.raiseIssue")}
                </Button>
              </div>
            )
          ))}
      </div>
    </QualitySection>
  );
}

function CancelLotDialog({
  open,
  onOpenChange,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("quality:lots.cancelTitle")}</DialogTitle>
          <DialogDescription>
            {t("quality:lots.cancelDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-1.5">
          <Label htmlFor={id}>{t("quality:lots.fields.cancelReason")}</Label>
          <Textarea
            id={id}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:actions.close")}
          </Button>
          <Button
            variant="destructive"
            loading={pending}
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {t("quality:lots.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens an NCR for a rejected lot, in the work order's project or a chosen one. */
function RaiseIssueDialog({
  workspaceId,
  lot,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  lot: LotDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const id = useId();
  const { canInProject } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const raise = useOpenLotIssue(workspaceId, lot.id);
  const [projectId, setProjectId] = useState("");
  const list = (
    (projects ?? []) as { id: string; name: string; archivedAt?: unknown }[]
  ).filter(
    (project) => !project.archivedAt && canInProject(project.id, "createTasks"),
  );
  const fromOrder = Boolean(lot.workOrder);
  const chosen = list.find((project) => project.id === projectId);
  const only = list.length === 1 ? list[0].id : "";
  const value = projectId || (fromOrder ? "" : only);

  const submit = () =>
    raise.mutate(value || undefined, {
      onSuccess: ({ issueId }) => {
        onOpenChange(false);
        toast.success(t("quality:lots.toast.issueOpened"));
        void navigate({
          to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
          params: { workspaceId, issueId },
        });
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("quality:toast.saveError"))),
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("quality:lots.raiseIssue")}</DialogTitle>
          <DialogDescription>
            {t("quality:lots.raiseDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-1.5">
          <Label htmlFor={id}>{t("quality:lots.fields.project")}</Label>
          <Select
            value={value}
            onValueChange={(next) => setProjectId(String(next ?? ""))}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue>
                {chosen?.name ??
                  list.find((project) => project.id === value)?.name ??
                  (fromOrder
                    ? t("quality:lots.orderProject")
                    : t("quality:lots.chooseProject"))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {fromOrder && (
                <SelectItem value="">
                  {t("quality:lots.orderProject")}
                </SelectItem>
              )}
              {list.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:actions.close")}
          </Button>
          <Button
            loading={raise.isPending}
            disabled={!value && !fromOrder}
            onClick={submit}
          >
            {t("quality:lots.raiseIssue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
