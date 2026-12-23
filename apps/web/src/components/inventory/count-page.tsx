import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  Download,
  FileUp,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  type MoreAction,
  MoreActions,
  PropertyPanel,
  PropertyRow,
  RecordHeader,
  RecordLayout,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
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
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { StockCount } from "@/fetchers/inventory/counts";
import {
  useCountActions,
  useDeleteCount,
  useExportCount,
} from "@/hooks/mutations/inventory/use-count-mutations";
import { useCount } from "@/hooks/queries/inventory/use-counts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { inventoryErrorText, submissionKey } from "./count-errors";
import { CountFormDialog } from "./count-form-dialog";
import { CountImportDialog } from "./count-import-dialog";
import { CountProgress, CountStatusBadge } from "./count-labels";
import { CountLines } from "./count-lines";
import { useCountProblemText } from "./count-problems";
import { stockItemCode } from "./pickers";

type CountPageProps = {
  workspaceId: string;
  countId: string;
  search: ModuleSearch;
};

/** One stock count: its places, its results, and what happens next. */
export function CountPage(props: CountPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="inventory">
      <CountDetail {...props} />
    </AppGate>
  );
}

function CountDetail({ workspaceId, countId, search }: CountPageProps) {
  const { t } = useTranslation();
  const count = useCount(workspaceId, countId);
  const back = (
    <TopBarBack
      label={t("inventory:counts.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/inventory"
          params={{ workspaceId }}
          search={{ tab: "counts" }}
        />
      }
    />
  );
  if (count.data) {
    return (
      <CountView
        workspaceId={workspaceId}
        count={count.data}
        search={search}
        back={back}
      />
    );
  }
  const missing =
    count.error instanceof HttpError && count.error.status === 404;
  return (
    <WorkspaceLayout title={t("inventory:title")} back={back}>
      {count.isPending ? (
        <RecordSkeleton />
      ) : missing ? (
        <EmptyState
          title={t("inventory:counts.missingTitle")}
          description={t("inventory:counts.missingDescription")}
        />
      ) : (
        <LoadError onRetry={() => void count.refetch()} />
      )}
    </WorkspaceLayout>
  );
}

function CountView({
  workspaceId,
  count,
  search,
  back,
}: {
  workspaceId: string;
  count: StockCount;
  search: ModuleSearch;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canCountStock, canReadStock } = useWorkspacePermission();
  const actions = useCountActions(workspaceId, count.id);
  const remove = useDeleteCount(workspaceId);
  const exportFile = useExportCount(workspaceId, count.id);
  const preflight = usePreflight<StockCount>();
  const problemText = useCountProblemText();
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [posting, setPosting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [recount, setRecount] = useState<ReadonlySet<string>>(new Set());

  const may = (action: string) => count.allowedActions.includes(action);
  const open = count.status !== "posted" && count.status !== "cancelled";
  const editable = count.status === "counting" && canCountStock();
  const onError = (caught: unknown) =>
    toast.error(inventoryErrorText(caught, t("inventory:counts.actionFailed")));
  const onSearchChange = (patch: ModuleSearch) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inventory/counts/$countId",
      params: { workspaceId, countId: count.id },
      search: patchModuleSearch(search, patch),
      replace: true,
    });

  const start = () =>
    void preflight.run(() => actions.start.mutateAsync()).catch(onError);
  const confirm = () =>
    void preflight
      .run(async (codes) => {
        const result = await actions.confirm.mutateAsync(codes);
        // The review opens on the places that differ, not on an old filter.
        onSearchChange({ view: "", q: "", binId: "" });
        return result;
      })
      .catch(onError);
  const reopen = () =>
    actions.reopen.mutate([...recount], {
      onSuccess: () => {
        const again = recount.size > 0;
        setRecount(new Set());
        onSearchChange({ view: again ? "uncounted" : "", q: "", binId: "" });
      },
      onError,
    });
  const post = (postingDate: string | undefined) => {
    // One key per press of the button, kept while warnings are read.
    const idempotencyKey = submissionKey();
    setPosting(false);
    void preflight
      .run(async (acknowledgedWarnings) => {
        const result = await actions.post.mutateAsync({
          postingDate,
          acknowledgedWarnings,
          idempotencyKey,
        });
        toast.success(
          result.status === "in_approval"
            ? t("inventory:counts.lead.sentToApproval")
            : t("inventory:counts.lead.postedToast", { number: count.number }),
        );
        return result;
      })
      .catch(onError);
  };

  const more: MoreAction[] = [];
  if (open && canReadStock() && canCountStock()) {
    more.push({
      id: "edit",
      label: t("inventory:counts.edit"),
      icon: Pencil,
      onSelect: () => setEditing(true),
    });
  }
  if (count.status !== "draft") {
    more.push({
      id: "export",
      label: t("inventory:counts.export"),
      icon: Download,
      onSelect: () => exportFile.mutate(undefined, { onError }),
    });
  }
  if (editable) {
    more.push({
      id: "import",
      label: t("inventory:counts.import.open"),
      icon: FileUp,
      onSelect: () => setImporting(true),
    });
  }
  if (may("cancel") && count.status !== "draft") {
    more.push({
      id: "cancel",
      label: t("inventory:counts.cancel.open"),
      icon: Ban,
      destructive: true,
      onSelect: () => setCancelling(true),
    });
  }
  if (may("cancel") && count.status === "draft") {
    more.push({
      id: "delete",
      label: t("inventory:counts.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setDeleting(true),
    });
  }

  const { scope } = count;
  const when = (value: string) => formatDateTime(value, i18n.language);

  return (
    <WorkspaceLayout
      title={t("inventory:title")}
      back={back}
      headerActions={<MoreActions actions={more} />}
    >
      <PageTitle title={count.name ?? count.number} />
      <RecordLayout
        header={
          <RecordHeader
            eyebrow={
              <>
                <span className="font-mono text-muted-foreground text-sm">
                  {count.number}
                </span>
                <CountStatusBadge status={count.status} />
              </>
            }
            title={
              count.name ??
              t("inventory:counts.untitled", { site: count.site.name })
            }
          />
        }
        lead={
          <CountLead
            workspaceId={workspaceId}
            count={count}
            mayStart={may("start")}
            mayConfirm={may("confirm")}
            mayReopen={may("reopen")}
            mayPost={may("post")}
            busy={
              preflight.pending
                ? "main"
                : actions.reopen.isPending
                  ? "reopen"
                  : null
            }
            onStart={start}
            onConfirm={confirm}
            onReopen={reopen}
            onPost={() => setPosting(true)}
            recount={recount.size}
          />
        }
        aside={
          <PropertyPanel title={t("inventory:counts.properties.title")}>
            <PropertyRow label={t("inventory:counts.form.site")}>
              {count.site.name}
            </PropertyRow>
            <PropertyRow label={t("inventory:counts.form.bins")}>
              {scope.bins.length === 0
                ? t("inventory:counts.properties.allBins")
                : scope.bins.map((bin) => bin.code).join(", ")}
            </PropertyRow>
            <PropertyRow label={t("inventory:counts.form.items")}>
              {scope.items.length === 0 && scope.categories.length === 0
                ? t("inventory:counts.properties.allItems")
                : [
                    ...scope.categories.map((category) => category.name),
                    ...scope.items.map(stockItemCode),
                  ].join(", ")}
            </PropertyRow>
            <PropertyRow label={t("inventory:counts.properties.expected")}>
              {count.blind
                ? count.expectedVisible && count.status !== "posted"
                  ? t("inventory:counts.properties.blindManager")
                  : t("inventory:counts.properties.blind")
                : t("inventory:counts.properties.shown")}
            </PropertyRow>
            <PropertyRow label={t("inventory:counts.form.includeZero")}>
              {scope.includeZero
                ? t("inventory:counts.properties.yes")
                : t("inventory:counts.properties.no")}
            </PropertyRow>
            <PropertyRow label={t("inventory:counts.properties.createdBy")}>
              {count.createdBy?.name ?? "—"}
            </PropertyRow>
            {count.snapshotAt && (
              <PropertyRow label={t("inventory:counts.properties.started")}>
                {when(count.snapshotAt)}
              </PropertyRow>
            )}
            {count.confirmedAt && (
              <PropertyRow label={t("inventory:counts.properties.confirmed")}>
                {[count.confirmedBy?.name, when(count.confirmedAt)]
                  .filter(Boolean)
                  .join(" · ")}
              </PropertyRow>
            )}
            {count.postedAt && (
              <PropertyRow label={t("inventory:counts.properties.posted")}>
                {[count.postedBy?.name, when(count.postedAt)]
                  .filter(Boolean)
                  .join(" · ")}
              </PropertyRow>
            )}
            {count.task && (
              <PropertyRow label={t("inventory:counts.properties.task")}>
                <Link
                  className="min-w-0 truncate underline-offset-2 hover:underline"
                  to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                  params={{
                    workspaceId,
                    projectId: count.task.projectId,
                    taskId: count.task.id,
                  }}
                >
                  {count.task.key} · {count.task.title}
                </Link>
              </PropertyRow>
            )}
            {count.notes && (
              <PropertyRow label={t("inventory:counts.form.notes")}>
                <span className="whitespace-pre-line">{count.notes}</span>
              </PropertyRow>
            )}
          </PropertyPanel>
        }
      >
        {count.status !== "draft" && (
          <CountLines
            // Filters typed for one stage mean nothing in the next.
            key={count.status}
            workspaceId={workspaceId}
            count={count}
            editable={editable}
            selected={
              may("reopen") && count.status === "confirmed" ? recount : null
            }
            onSelectedChange={setRecount}
            search={search}
            onSearchChange={onSearchChange}
          />
        )}
        {/* The history names quantities: the API keeps it for readers. */}
        {canReadStock() && (
          <CountHistory workspaceId={workspaceId} count={count} />
        )}
      </RecordLayout>

      <PreflightDialog {...preflight.dialogProps} describe={problemText} />
      <PostDialog
        count={count}
        open={posting}
        onOpenChange={setPosting}
        onPost={post}
      />
      <CountFormDialog
        workspaceId={workspaceId}
        count={count}
        open={editing}
        onOpenChange={setEditing}
      />
      <CountImportDialog
        workspaceId={workspaceId}
        count={count}
        open={importing}
        onOpenChange={setImporting}
      />
      <ConfirmDelete
        name={count.number}
        description={t("inventory:counts.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(count.id, {
            onSuccess: () => {
              setDeleting(false);
              void navigate({
                to: "/dashboard/workspace/$workspaceId/inventory",
                params: { workspaceId },
                search: { tab: "counts" },
                replace: true,
              });
            },
            onError,
          })
        }
      />
      <AlertDialog open={cancelling} onOpenChange={setCancelling}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inventory:counts.cancel.title", { number: count.number })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inventory:counts.cancel.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("inventory:counts.cancel.keep")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={actions.cancel.isPending}
              onClick={() =>
                actions.cancel.mutate(undefined, {
                  onSuccess: () => setCancelling(false),
                  onError,
                })
              }
            >
              {t("inventory:counts.cancel.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </WorkspaceLayout>
  );
}

/** Where the count stands, and the one thing to do next. */
function CountLead({
  workspaceId,
  count,
  mayStart,
  mayConfirm,
  mayReopen,
  mayPost,
  busy,
  onStart,
  onConfirm,
  onReopen,
  onPost,
  recount,
}: {
  workspaceId: string;
  count: StockCount;
  mayStart: boolean;
  mayConfirm: boolean;
  mayReopen: boolean;
  mayPost: boolean;
  busy: "main" | "reopen" | null;
  onStart: () => void;
  onConfirm: () => void;
  onReopen: () => void;
  onPost: () => void;
  /** Lines chosen to be counted again. */
  recount: number;
}) {
  const { t } = useTranslation();
  const { status, progress, approval } = count;
  const uncounted = progress.lines - progress.counted;
  const approved = status === "confirmed" && approval?.status === "approved";

  const text: Record<StockCount["status"], string> = {
    draft: mayStart
      ? t("inventory:counts.lead.draft")
      : t("inventory:counts.lead.draftWaiting"),
    counting:
      count.blind && !count.expectedVisible
        ? t("inventory:counts.lead.countingBlind")
        : t("inventory:counts.lead.counting"),
    confirmed: approved
      ? t("inventory:counts.lead.approved")
      : mayPost
        ? t("inventory:counts.lead.confirmed")
        : t("inventory:counts.lead.confirmedWaiting"),
    in_approval: t("inventory:counts.lead.inApproval"),
    posted: t("inventory:counts.lead.posted"),
    cancelled: t("inventory:counts.lead.cancelled"),
  };

  const reopen = mayReopen && (
    <Button
      variant="outline"
      loading={busy === "reopen"}
      disabled={busy !== null}
      onClick={onReopen}
    >
      <RotateCcw aria-hidden />
      {recount > 0
        ? t("inventory:counts.lead.recount", { count: recount })
        : t("inventory:counts.lead.reopen")}
    </Button>
  );

  return (
    <section
      aria-label={t("inventory:counts.lead.label")}
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      {status !== "draft" && (
        <div className="flex flex-col gap-1.5">
          <CountProgress progress={progress} />
          <p className="flex flex-wrap gap-x-3 text-muted-foreground text-sm">
            {status !== "counting" && uncounted > 0 && (
              <span>
                {t("inventory:counts.lead.uncounted", { count: uncounted })}
              </span>
            )}
            {progress.found > 0 && (
              <span>
                {t("inventory:counts.lead.found", { count: progress.found })}
              </span>
            )}
            {progress.different !== null && progress.counted > 0 && (
              <span>
                {progress.different === 0
                  ? t("inventory:counts.lead.noDifference")
                  : t("inventory:counts.different", {
                      count: progress.different,
                    })}
              </span>
            )}
          </p>
        </div>
      )}
      <p className="text-sm">{text[status]}</p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {status === "draft" && mayStart && (
          <Button
            loading={busy === "main"}
            disabled={busy !== null}
            onClick={onStart}
          >
            <Play aria-hidden />
            {t("inventory:counts.lead.start")}
          </Button>
        )}
        {status === "counting" && mayConfirm && (
          <Button
            loading={busy === "main"}
            disabled={busy !== null}
            onClick={onConfirm}
          >
            <CheckCheck aria-hidden />
            {t("inventory:counts.lead.confirm")}
          </Button>
        )}
        {status === "confirmed" && mayPost && (
          <Button
            loading={busy === "main"}
            disabled={busy !== null}
            onClick={onPost}
          >
            <CheckCheck aria-hidden />
            {t("inventory:counts.lead.post")}
          </Button>
        )}
        {status === "in_approval" && approval?.canSee && (
          <Button
            variant="outline"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: approval.projectId,
                  taskId: approval.taskId,
                }}
              />
            }
          >
            {t("inventory:counts.lead.openApproval")}
          </Button>
        )}
        {reopen}
      </div>
    </section>
  );
}

function PostDialog({
  count,
  open,
  onOpenChange,
  onPost,
}: {
  count: StockCount;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPost: (postingDate: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [date, setDate] = useState("");
  const different = count.progress.different ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setDate("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            onPost(date || undefined);
            setDate("");
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("inventory:counts.post.title", { number: count.number })}
            </DialogTitle>
            <DialogDescription>
              {different === 0
                ? t("inventory:counts.post.nothing")
                : t("inventory:counts.post.description", { count: different })}
            </DialogDescription>
          </DialogHeader>
          {different > 0 && (
            <DialogPanel className="flex flex-col items-start gap-1.5">
              <Label htmlFor={`${id}-date`}>
                {t("inventory:counts.post.date")}
              </Label>
              <Input
                id={`${id}-date`}
                type="date"
                className="sm:max-w-56"
                value={date}
                aria-describedby={`${id}-hint`}
                onChange={(event) => setDate(event.target.value)}
              />
              <p id={`${id}-hint`} className="text-muted-foreground text-xs">
                {t("inventory:counts.post.dateHint")}
              </p>
            </DialogPanel>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("inventory:counts.form.cancel")}
            </Button>
            <Button type="submit">
              {different === 0
                ? t("inventory:counts.post.close")
                : t("inventory:counts.post.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CountHistory({
  workspaceId,
  count,
}: {
  workspaceId: string;
  count: StockCount;
}) {
  const { t } = useTranslation();
  const describe = (action: string, changes: Record<string, unknown>) => {
    const number = (key: string) => Number(changes[key] ?? 0);
    switch (action) {
      case "started":
        return t("inventory:counts.history.started", {
          count: number("lines"),
        });
      case "confirmed":
        return t("inventory:counts.history.confirmed");
      case "reopened":
        return number("recount") > 0
          ? t("inventory:counts.history.recount", { count: number("recount") })
          : t("inventory:counts.history.reopened");
      case "cancelled":
        return t("inventory:counts.history.cancelled");
      case "approval_requested":
        return t("inventory:counts.history.approvalRequested");
      case "approved":
        return t("inventory:counts.history.approved");
      case "approval_declined":
        return t("inventory:counts.history.approvalDeclined");
      case "results_imported":
        return t("inventory:counts.history.imported", {
          count: number("rows"),
        });
      case "posted":
        return t("inventory:counts.history.posted");
      default:
        return null;
    }
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType="inventory_count"
      recordId={count.id}
      describeAction={describe}
      describeWarning={(code) =>
        code === "uncounted_lines"
          ? t("inventory:counts.history.uncountedAccepted")
          : code === "negative_stock"
            ? t("inventory:counts.history.shortAccepted")
            : null
      }
      describeField={(field) =>
        field === "name"
          ? t("inventory:counts.form.name")
          : field === "notes"
            ? t("inventory:counts.form.notes")
            : field === "blind"
              ? t("inventory:counts.form.blind")
              : null
      }
    />
  );
}
