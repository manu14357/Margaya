import { Lock, TriangleAlert } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ItemMethodDetail,
  ItemMethodLock,
} from "@/fetchers/item-method/item-method";
import { useItemMethodWrite } from "@/hooks/mutations/item-method/use-item-method-mutations";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";

// Shared pieces of the make-method screens: labels, badges, the lock
// banner, loading and error states, and the one write runner every
// editor action goes through (warnings to acknowledge, refusals as toasts).

export type MethodStatus = "draft" | "active" | "archived";
export type LineType = "sub_assembly" | "kit" | "bought" | "stock";
export type OperationType = "process" | "assembly" | "inspection";
export type StepKind = "pass_fail" | "number" | "text" | "photo" | "list";
export type LockReason = NonNullable<ItemMethodLock["reason"]>;

export const LINE_TYPES: readonly LineType[] = [
  "sub_assembly",
  "kit",
  "bought",
  "stock",
];
export const OPERATION_TYPES: readonly OperationType[] = [
  "process",
  "assembly",
  "inspection",
];
export const STEP_KINDS: readonly StepKind[] = [
  "pass_fail",
  "number",
  "text",
  "photo",
  "list",
];

export function useItemMethodLabels() {
  const { t } = useTranslation();
  return {
    status: {
      draft: t("itemMethods:status.draft"),
      active: t("itemMethods:status.active"),
      archived: t("itemMethods:status.archived"),
    } satisfies Record<MethodStatus, string>,
    lineType: {
      sub_assembly: t("itemMethods:lineType.sub_assembly"),
      kit: t("itemMethods:lineType.kit"),
      bought: t("itemMethods:lineType.bought"),
      stock: t("itemMethods:lineType.stock"),
    } satisfies Record<LineType, string>,
    operationType: {
      process: t("itemMethods:operationType.process"),
      assembly: t("itemMethods:operationType.assembly"),
      inspection: t("itemMethods:operationType.inspection"),
    } satisfies Record<OperationType, string>,
    stepKind: {
      pass_fail: t("itemMethods:stepKind.pass_fail"),
      number: t("itemMethods:stepKind.number"),
      text: t("itemMethods:stepKind.text"),
      photo: t("itemMethods:stepKind.photo"),
      list: t("itemMethods:stepKind.list"),
    } satisfies Record<StepKind, string>,
    lockReason: {
      not_draft: t("itemMethods:lock.not_draft"),
      change_frozen: t("itemMethods:lock.change_frozen"),
      release_enforced: t("itemMethods:lock.release_enforced"),
      change_owned: t("itemMethods:lock.change_owned"),
    } satisfies Record<LockReason, string>,
  };
}

export type ItemMethodLabels = ReturnType<typeof useItemMethodLabels>;

/** An item's number, with its revision when it has one: "IT-00012 B". */
export function itemCode(item: { number: string; revision: string }) {
  return item.revision ? `${item.number} ${item.revision}` : item.number;
}

/** The error body's JSON, for the method refusals that carry a code. */
function errorBody(error: unknown): Record<string, unknown> | null {
  if (!(error instanceof HttpError)) return null;
  try {
    const body: unknown = JSON.parse(error.message);
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The sentence for a refused method write, in the reader's language. */
export function useMethodErrorText() {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  return useCallback(
    (error: unknown) => {
      const body = errorBody(error);
      if (body?.code === "METHOD_LOCKED") {
        const reason = body.reason as LockReason | undefined;
        if (reason && reason in labels.lockReason) {
          return labels.lockReason[reason];
        }
      }
      if (body?.code === "BOM_LOOP") return t("itemMethods:errors.loop");
      if (body?.code === "METHOD_ALREADY_ACTIVE") {
        return t("itemMethods:errors.alreadyActive");
      }
      if (body && typeof body.message === "string") return body.message;
      if (
        error instanceof HttpError &&
        error.status < 500 &&
        error.message &&
        !error.message.startsWith("{")
      ) {
        return error.message;
      }
      return t("itemMethods:errors.generic");
    },
    [labels, t],
  );
}

const problemItem = ({ values }: PostingProblem) =>
  itemCode({
    number: String(values?.number ?? ""),
    revision: String(values?.revision ?? ""),
  });

/** The app's own sentence for the warnings a method write can raise. */
export function useDescribeMethodProblem() {
  const { t } = useTranslation();
  return useCallback(
    (problem: PostingProblem) => {
      if (problem.code === "item_method.released_revision") {
        return t("itemMethods:warnings.releasedRevision");
      }
      if (problem.code === "item_method.component_superseded") {
        return t("itemMethods:warnings.componentSuperseded", {
          number: String(problem.values?.number ?? ""),
        });
      }
      if (problem.code === "item_obsolete") {
        return t("items:problems.obsolete", { name: problemItem(problem) });
      }
      if (problem.code === "item_draft_revision") {
        return t("items:problems.draftRevision", {
          name: problemItem(problem),
        });
      }
      return problem.message;
    },
    [t],
  );
}

/**
 * Runs editor writes that answer with the method detail. Warnings come back
 * as a dialog to acknowledge and resend; any other refusal is a toast.
 *
 *   const writer = useMethodWriter(workspaceId);
 *   writer.run((ack) => addItemMethodLine(methodId, { ...input, acknowledgedWarnings: ack }), t("…"));
 *   {writer.dialog}
 */
export function useMethodWriter(workspaceId: string) {
  const write = useItemMethodWrite(workspaceId);
  const preflight = usePreflight<ItemMethodDetail>();
  const errorText = useMethodErrorText();
  const describe = useDescribeMethodProblem();

  const run = useCallback(
    async (
      send: (acknowledgedWarnings: string[]) => Promise<ItemMethodDetail>,
      success?: string,
    ): Promise<ItemMethodDetail | undefined> => {
      try {
        return await preflight.run((acknowledged) =>
          write.mutateAsync(() => send(acknowledged), {
            onSuccess: () => {
              if (success) toast.success(success);
            },
            onError: (error) => {
              if (!readPreflight(error)) toast.error(errorText(error));
            },
          }),
        );
      } catch {
        // Already shown as a toast by onError.
        return undefined;
      }
    },
    [preflight, write, errorText],
  );

  return {
    run,
    pending: write.isPending,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

const STATUS_VARIANT = {
  draft: "outline",
  active: "success",
  archived: "secondary",
} as const;

export function MethodStatusBadge({ status }: { status: MethodStatus }) {
  const labels = useItemMethodLabels();
  return (
    <Badge variant={STATUS_VARIANT[status]} size="sm">
      {labels.status[status]}
    </Badge>
  );
}

/** A line whose component has a newer current revision. */
export function OutdatedBadge() {
  const { t } = useTranslation();
  return (
    <Badge
      variant="warning"
      size="sm"
      className="shrink-0"
      title={t("itemMethods:bom.outdatedHint")}
    >
      {t("itemMethods:bom.outdated")}
    </Badge>
  );
}

/** Why the method can't be edited, or that edits need an acknowledgement. */
export function LockBanner({ lock }: { lock: ItemMethodLock }) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  if (lock.editable && !lock.needsAcknowledgement) return null;
  const locked = !lock.editable && lock.reason;
  return (
    <div
      role="note"
      className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm"
    >
      {locked ? (
        <Lock
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      ) : (
        <TriangleAlert
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
      )}
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">
          {locked
            ? t("itemMethods:lock.title")
            : t("itemMethods:lock.warnTitle")}
        </p>
        <p className="text-muted-foreground">
          {locked && lock.reason
            ? labels.lockReason[lock.reason]
            : t("itemMethods:warnings.releasedRevision")}
        </p>
      </div>
    </div>
  );
}

/** Placeholder rows while a list loads. */
export function MethodRowsSkeleton({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("itemMethods:common.loading")}
      className="divide-y divide-border/60 rounded-md border border-border bg-card"
    >
      {Array.from({ length: rows }, (_, index) => `im-skeleton-${index}`).map(
        (key) => (
          <div
            key={key}
            className="flex min-h-12 flex-col justify-center gap-2 px-3 py-2 md:flex-row md:items-center md:gap-3"
          >
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 flex-1" />
          </div>
        ),
      )}
    </div>
  );
}

/** A section that failed to load, with a retry. */
export function MethodLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md border border-border px-3 py-4 text-muted-foreground text-sm"
    >
      <span>{t("itemMethods:common.loadError")}</span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        {t("itemMethods:common.retry")}
      </Button>
    </div>
  );
}

/** "Delete …?" with what it means; the action waits for `pending`. */
export function ConfirmMethodDelete({
  title,
  description,
  open,
  onOpenChange,
  onConfirm,
  pending,
}: {
  title: string;
  description: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  pending?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("itemMethods:common.cancel")}
          </AlertDialogClose>
          <Button variant="destructive" loading={pending} onClick={onConfirm}>
            {t("itemMethods:common.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
