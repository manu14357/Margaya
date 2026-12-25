import { Link, useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2,
  ClipboardX,
  Ellipsis,
  FileDown,
  FilePen,
  RotateCcw,
  SquareArrowOutUpRight,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NcrHelp } from "@/components/ai-plant/ncr-help";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import {
  PdfNoteDialog,
  useRecordPdfDownload,
} from "@/components/pdf/download-pdf-button";
import { CollapsibleProperties } from "@/components/record-page/collapsible-properties";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { useSignatureStep } from "@/components/signatures/use-signature-step";
import TaskAttachments from "@/components/task/task-attachments";
import TaskDescription from "@/components/task/task-description";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { IssueDetail } from "@/fetchers/quality/quality";
import {
  useCloseIssue,
  useDeleteIssue,
  useReopenIssue,
  useUpdateIssue,
} from "@/hooks/mutations/quality/use-quality-mutations";
import { useIssue, useIssueTypes } from "@/hooks/queries/quality/use-quality";
import { ProjectScope } from "@/hooks/use-project-scope";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { IssueActionsSection } from "./issue-actions-section";
import { IssueChangeRequestsSection } from "./issue-change-requests";
import { IssueLinesSection } from "./issue-lines-section";
import { IssueLinksSection } from "./issue-links-section";
import { IssueTaskProperties } from "./issue-task-fields";
import {
  type Containment,
  type Disposition,
  SEVERITIES,
  type Severity,
  SOURCES,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  RecordPageSkeleton,
  readQuantity,
  shortDate,
} from "./quality-states";
import {
  IssueStatusChip,
  PropertyPanel,
  PropertyRow,
  QualitySection,
  SeverityMark,
} from "./quality-ui";
import {
  IssueScarsSection,
  IssueSupplierRow,
} from "./suppliers/issue-supplier";

const ISSUE_RECORD = "quality_issue";
const NO_TYPE = "none";
// Property values: compact controls that fill their column.
const PROPERTY_SELECT = "h-8 w-full min-w-0 text-sm sm:h-7";

/** One NCR: details, material and dispositions, actions, links, history. */
export default function IssueDetailPage({
  workspaceId,
  issueId,
}: {
  workspaceId: string;
  issueId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <IssueDetailContent workspaceId={workspaceId} issueId={issueId} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Quality is off. */
function IssueDetailContent({
  workspaceId,
  issueId,
}: {
  workspaceId: string;
  issueId: string;
}) {
  const { t } = useTranslation();
  const issue = useIssue(workspaceId, issueId);
  const notFound =
    issue.error instanceof HttpError && issue.error.status === 404;
  const back = (
    <TopBarBack
      label={t("quality:issue.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/quality"
          params={{ workspaceId }}
          search={{ tab: "issues" }}
        />
      }
    />
  );

  if (issue.data && !notFound) {
    // The NCR's project rules what may be done here, as on its task.
    return (
      <ProjectScope projectId={issue.data.projectId}>
        <IssueView workspaceId={workspaceId} issue={issue.data} back={back} />
      </ProjectScope>
    );
  }
  return (
    <>
      <PageTitle title={t("quality:title")} />
      <WorkspaceLayout title={t("quality:title")} back={back}>
        {issue.isPending ? (
          <RecordPageSkeleton />
        ) : notFound ? (
          <QualityEmpty
            icon={<ClipboardX aria-hidden />}
            title={t("quality:issue.notFoundTitle")}
            description={t("quality:issue.notFoundDescription")}
          />
        ) : (
          <QualityLoadError onRetry={() => void issue.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function IssueView({
  workspaceId,
  issue,
  back,
}: {
  workspaceId: string;
  issue: IssueDetail;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    canUpdateQualityIssues,
    canCloseQualityIssues,
    canReopenLockedTasks,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const report = useRecordPdfDownload({
    workspaceId,
    recordType: ISSUE_RECORD,
    recordId: issue.id,
    document: "report",
  });
  const canEdit = !isCheckingPermissions && canUpdateQualityIssues();
  const canDecide = !isCheckingPermissions && canCloseQualityIssues();
  const closed = Boolean(issue.closedAt);
  const close = useCloseIssue(workspaceId, issue.id);
  const reopen = useReopenIssue(workspaceId, issue.id);
  const remove = useDeleteIssue(workspaceId);
  const preflight = usePreflight<IssueDetail>();
  const signing = useSignatureStep(workspaceId, "quality_issue_close");
  const labels = useQualityLabels();
  const types = useIssueTypes(workspaceId, true);
  const [reopening, setReopening] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reportNote, setReportNote] = useState(false);

  const warningText = (code: string): string | null => {
    switch (code) {
      case "pending_lines":
        return t("quality:close.pendingLines");
      case "rework_open":
        return t("quality:close.reworkOpen");
      case "no_verification":
        return t("quality:close.noVerification");
      case "open_verification":
        return t("quality:close.openVerification");
      case "open_actions":
        return t("quality:close.openActions");
      case "no_lines":
        return t("quality:close.noLines");
      case "steps_open":
        return t("quality:close.stepsOpen");
      case "steps_waiting":
        return t("quality:close.stepsWaiting");
      case "steps_nothing_left":
        return t("quality:close.stepsNothingLeft");
      default:
        return null;
    }
  };
  // History stores raw field names and values; show them as the form does.
  const describeField = (field: string): string | null => {
    switch (field) {
      case "severity":
        return t("quality:fields.severity");
      case "source":
        return t("quality:fields.source");
      case "issueTypeId":
        return t("quality:fields.type");
      case "quantity":
        return t("quality:fields.quantity");
      case "containment":
        return t("quality:fields.containment");
      default:
        return null;
    }
  };
  const describeValue = (field: string, value: string): string | null => {
    if (field === "severity") return labels.severity[value as Severity] ?? null;
    if (field === "source") return labels.source[value as Source] ?? null;
    if (field === "containment") {
      return labels.containment[value as Containment] ?? null;
    }
    if (field === "issueTypeId") {
      return types.data?.types.find((type) => type.id === value)?.name ?? null;
    }
    return null;
  };
  const describeProblem = (problem: PostingProblem) =>
    warningText(problem.code) ?? problem.message;
  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    // Entries written before the history kept names fall back to the
    // general sentence.
    const text = (key: string) =>
      typeof changes[key] === "string" && changes[key]
        ? (changes[key] as string)
        : null;
    const line = text("description");
    const title = text("title");
    switch (action) {
      case "line_added":
        return line
          ? t("quality:history.lineAddedNamed", { name: line })
          : t("quality:history.lineAdded");
      case "line_updated":
        return line
          ? t("quality:history.lineUpdatedNamed", { name: line })
          : t("quality:history.lineUpdated");
      case "line_split":
        return line
          ? t("quality:history.lineSplitNamed", { name: line })
          : t("quality:history.lineSplit");
      case "line_removed":
        return line
          ? t("quality:history.lineRemovedNamed", { name: line })
          : t("quality:history.lineRemoved");
      case "disposition_set": {
        const decision = labels.disposition[text("to") as Disposition];
        return line && decision
          ? t("quality:history.dispositionSetNamed", { name: line, decision })
          : t("quality:history.dispositionSet");
      }
      case "action_added":
        return title
          ? t("quality:history.actionAddedNamed", { name: title })
          : t("quality:history.actionAdded");
      case "action_updated":
        return title
          ? t("quality:history.actionUpdatedNamed", { name: title })
          : t("quality:history.actionUpdated");
      case "action_removed":
        return title
          ? t("quality:history.actionRemovedNamed", { name: title })
          : t("quality:history.actionRemoved");
      case "lots_held":
        return t("quality:history.lotsHeld");
      case "carried_out": {
        const number = text("documentNumber") ?? "";
        return line
          ? t("quality:history.carriedOutNamed", { name: line, number })
          : t("quality:history.carriedOut", { number });
      }
      case "rework_done":
        return line
          ? t("quality:history.reworkDoneNamed", { name: line })
          : t("quality:history.reworkDone");
      case "rework_reopened":
        return line
          ? t("quality:history.reworkReopenedNamed", { name: line })
          : t("quality:history.reworkReopened");
      case "change_request_started": {
        const number = text("number");
        return number
          ? t("quality:history.changeRequestStarted", { number })
          : null;
      }
      case "link_added":
        return t("quality:history.linkAdded");
      case "link_removed":
        return t("quality:history.linkRemoved");
      case "closed":
        return t("quality:history.closed");
      case "reopened":
        return t("quality:history.reopened");
      default:
        return null;
    }
  };

  const runClose = async () => {
    let closedNow = false;
    try {
      // The signature (when asked) comes first; the close's warnings then
      // open over it and the same signature goes with the acknowledgement.
      await signing.run(["approved"], async (signature) => {
        const result = await preflight.run((codes) =>
          close.mutateAsync({ acknowledgedWarnings: codes, signature }),
        );
        closedNow = Boolean(result);
      });
      if (closedNow) toast.success(t("quality:toast.closed"));
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.closeError")));
    }
  };

  // The one primary action, then the rest behind "More actions".
  const headerActions = (
    <>
      {!closed && canDecide && (
        <Button
          size="xs"
          className="gap-1"
          aria-label={t("quality:issue.close")}
          loading={close.isPending || preflight.pending}
          onClick={() => void runClose()}
        >
          <CheckCircle2 aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:issue.close")}
          </TopBarLabel>
        </Button>
      )}
      {closed && canDecide && (
        <Button
          variant="outline"
          size="xs"
          className="gap-1"
          aria-label={t("quality:issue.reopen")}
          onClick={() => setReopening(true)}
        >
          <RotateCcw aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:issue.reopen")}
          </TopBarLabel>
        </Button>
      )}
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
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem
            disabled={report.busy}
            onClick={() => void report.download()}
          >
            <FileDown aria-hidden />
            {report.label}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={report.busy}
            onClick={() => setReportNote(true)}
          >
            <FilePen aria-hidden />
            {t("quality:report.withNote")}
          </DropdownMenuItem>
          {!closed && canEdit && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2 aria-hidden />
                {t("quality:issue.deleteAction")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  return (
    <>
      <PageTitle title={`${issue.number} · ${issue.task.title}`} />
      <WorkspaceLayout
        title={issue.number}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          <header className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-muted-foreground text-xs">
                {issue.number}
              </span>
              <IssueStatusChip closed={closed} />
              <SeverityMark severity={issue.severity} />
            </div>
            <h1 className="break-words font-semibold text-foreground text-xl leading-7 tracking-tight">
              {issue.task.title}
            </h1>
            <p className="text-muted-foreground text-xs">
              {closed
                ? t("quality:issue.closedBy", {
                    name: issue.closedBy?.name ?? t("quality:someone"),
                    date: shortDate(issue.closedAt, i18n.language),
                  })
                : t("quality:issue.openedBy", {
                    name: issue.createdBy?.name ?? t("quality:someone"),
                    date: shortDate(issue.createdAt, i18n.language),
                  })}
            </p>
          </header>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
            <aside className="min-w-0 lg:sticky lg:top-0 lg:order-2">
              <CollapsibleProperties>
                <IssueProperties
                  workspaceId={workspaceId}
                  issue={issue}
                  canEdit={canEdit}
                />
              </CollapsibleProperties>
            </aside>
            <div className="flex min-w-0 flex-col gap-8 lg:order-1">
              {!closed && issue.closeFindings.length > 0 && (
                <Alert variant="warning" aria-live="polite">
                  <TriangleAlert aria-hidden />
                  <AlertTitle>{t("quality:close.beforeClosing")}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc space-y-0.5 ps-4">
                      {issue.closeFindings.map((finding) => (
                        <li key={finding.code}>
                          {describeProblem(finding)}{" "}
                          <span className="sr-only">
                            {finding.severity === "block"
                              ? t("quality:close.blocks")
                              : t("quality:close.warns")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
              <QualitySection
                id="quality-description-heading"
                title={t("quality:issue.descriptionTitle")}
              >
                <TaskDescription taskId={issue.task.id} />
                {/* Files attached with the editor's paperclip, or dropped here. */}
                <TaskAttachments taskId={issue.task.id} />
              </QualitySection>
              <IssueLinesSection
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
                canDecide={canDecide}
              />
              <NcrHelp
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
              />
              <IssueActionsSection
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
              />
              <IssueScarsSection
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
              />
              <IssueChangeRequestsSection
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
              />
              <IssueLinksSection
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
              />
              <RecordTasksPanel
                workspaceId={workspaceId}
                recordType={ISSUE_RECORD}
                recordId={issue.id}
                canEdit={canEdit}
                closed={closed}
                ownTask={issue.task}
                defaultTaskTitle={issue.number}
              />
              <RecordSignatures
                workspaceId={workspaceId}
                recordType={ISSUE_RECORD}
                recordId={issue.id}
              />
              <RecordHistory
                workspaceId={workspaceId}
                recordType={ISSUE_RECORD}
                recordId={issue.id}
                describeAction={describeAction}
                describeWarning={warningText}
                describeField={describeField}
                describeValue={describeValue}
              />
            </div>
          </div>
        </div>
      </WorkspaceLayout>

      {signing.dialog}
      <PreflightDialog {...preflight.dialogProps} describe={describeProblem} />
      {reportNote && (
        <PdfNoteDialog pdf={report} onClose={() => setReportNote(false)} />
      )}
      <ReopenDialog
        open={reopening}
        onOpenChange={setReopening}
        locked={closed}
        canReopenLocked={canReopenLockedTasks()}
        pending={reopen.isPending}
        onReopen={async (reason) => {
          try {
            await reopen.mutateAsync({ reason });
            toast.success(t("quality:toast.reopened"));
            setReopening(false);
          } catch (caught) {
            toast.error(errorText(caught, t("quality:toast.saveError")));
          }
        }}
      />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("quality:issue.deleteTitle", { number: issue.number })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("quality:issue.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={async () => {
                try {
                  await remove.mutateAsync(issue.id);
                  toast.success(t("quality:toast.deleted"));
                  setDeleting(false);
                  void navigate({
                    to: "/dashboard/workspace/$workspaceId/quality",
                    params: { workspaceId },
                    search: { tab: "issues" },
                  });
                } catch (caught) {
                  toast.error(errorText(caught, t("quality:toast.saveError")));
                }
              }}
            >
              {t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/**
 * The NCR's properties, saved as they change: severity, source, type and
 * quantity, then the containment state and the NCR's task.
 */
function IssueProperties({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    severity: useId(),
    source: useId(),
    type: useId(),
    quantity: useId(),
  };
  const update = useUpdateIssue(workspaceId, issue.id);
  const types = useIssueTypes(workspaceId, true);
  const editable = canEdit && !issue.closedAt;
  const [quantity, setQuantity] = useState(
    issue.quantity === null ? "" : String(issue.quantity),
  );
  // Someone else's change arrives live; a half-typed value here is kept.
  const savedQuantity = issue.quantity === null ? "" : String(issue.quantity);
  const quantityInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== quantityInput.current) {
      setQuantity(savedQuantity);
    }
  }, [savedQuantity]);
  const live = (types.data?.types ?? []).filter(
    (type) => !type.archivedAt || type.id === issue.issueType?.id,
  );

  const save = (body: Parameters<typeof update.mutate>[0]) =>
    update.mutate(body, {
      onError: (caught) =>
        toast.error(errorText(caught, t("quality:toast.saveError"))),
    });

  const saveQuantity = () => {
    const amount = readQuantity(quantity);
    if (amount === undefined) {
      toast.error(t("quality:form.quantityInvalid"));
      setQuantity(savedQuantity);
      return;
    }
    if (amount !== issue.quantity) save({ quantity: amount });
  };

  return (
    <PropertyPanel title={t("quality:fields.title")}>
      <IssueTaskProperties workspaceId={workspaceId} issue={issue} />
      <PropertyRow label={t("quality:fields.severity")} htmlFor={ids.severity}>
        <Select
          value={issue.severity}
          disabled={!editable}
          onValueChange={(value) =>
            value && save({ severity: value as Severity })
          }
        >
          <SelectTrigger
            id={ids.severity}
            size="sm"
            className={PROPERTY_SELECT}
          >
            <SelectValue>
              <SeverityMark
                severity={issue.severity}
                className="font-normal text-sm"
              />
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {SEVERITIES.map((value) => (
              <SelectItem key={value} value={value}>
                <SeverityMark
                  severity={value}
                  className="font-normal text-sm"
                />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow label={t("quality:fields.source")} htmlFor={ids.source}>
        <Select
          value={issue.source}
          disabled={!editable}
          onValueChange={(value) => value && save({ source: value as Source })}
        >
          <SelectTrigger id={ids.source} size="sm" className={PROPERTY_SELECT}>
            <SelectValue>{labels.source[issue.source]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {SOURCES.map((value) => (
              <SelectItem key={value} value={value}>
                {labels.source[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <PropertyRow label={t("quality:fields.type")} htmlFor={ids.type}>
        <Select
          value={issue.issueType?.id ?? NO_TYPE}
          disabled={!editable}
          onValueChange={(value) =>
            save({
              issueTypeId: !value || value === NO_TYPE ? null : String(value),
            })
          }
        >
          <SelectTrigger id={ids.type} size="sm" className={PROPERTY_SELECT}>
            <SelectValue>
              {issue.issueType?.name ?? t("quality:fields.noType")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_TYPE}>
              {t("quality:fields.noType")}
            </SelectItem>
            {live.map((type) => (
              <SelectItem key={type.id} value={type.id}>
                {type.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropertyRow>
      <IssueSupplierRow
        workspaceId={workspaceId}
        issue={issue}
        canEdit={canEdit}
      />
      <PropertyRow label={t("quality:fields.quantity")} htmlFor={ids.quantity}>
        <Input
          ref={quantityInput}
          id={ids.quantity}
          inputMode="decimal"
          size="sm"
          disabled={!editable}
          value={quantity}
          placeholder="–"
          onChange={(event) => setQuantity(event.target.value)}
          onBlur={saveQuantity}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </PropertyRow>
      <PropertyRow label={t("quality:fields.containment")}>
        <span
          className={
            issue.containment === "uncontained"
              ? "font-medium text-warning-foreground"
              : "text-foreground"
          }
        >
          {labels.containment[issue.containment]}
        </span>
      </PropertyRow>
      <PropertyRow label={t("quality:fields.task")}>
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{
            workspaceId,
            projectId: issue.projectId,
            taskId: issue.task.id,
          }}
          className="inline-flex min-h-7 items-center gap-1 rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {issue.task.key}
          <SquareArrowOutUpRight aria-hidden className="size-3" />
          <span className="sr-only">{t("quality:fields.openTask")}</span>
        </Link>
      </PropertyRow>
    </PropertyPanel>
  );
}

function ReopenDialog({
  open,
  onOpenChange,
  locked,
  canReopenLocked,
  pending,
  onReopen,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locked: boolean;
  canReopenLocked: boolean;
  pending: boolean;
  onReopen: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void onReopen(reason.trim()).then(() => setReason(""));
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:reopen.title")}</DialogTitle>
            <DialogDescription>
              {locked && !canReopenLocked
                ? t("quality:reopen.lockedHint")
                : t("quality:reopen.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={id}>{t("quality:reopen.reason")}</Label>
            <Textarea
              id={id}
              required
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!reason.trim()}>
              {t("quality:issue.reopen")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
