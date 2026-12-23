import {
  AlertTriangle,
  Camera,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ListPlus,
  Loader2,
  MessageSquare,
  MoveRight,
  Package,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  ScanBarcode,
  Timer,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  blockerOfChange,
  dependentsOfChange,
  discardChange,
  retryChange,
  syncNow,
  useOfflineTasks,
} from "@/lib/offline-tasks/runtime";
import type {
  OutboxItem,
  OutboxKind,
  OutboxState,
} from "@/lib/offline-tasks/store";

// The outbox: every change made while offline, in the order it will be
// sent, with its sync state. Changes that need attention show the server's
// reason and can be retried or discarded; nothing is dropped silently.

const KIND_ICON: Record<OutboxKind, ReactNode> = {
  "task.create": <ListPlus aria-hidden className="size-4" />,
  "task.status": <MoveRight aria-hidden className="size-4" />,
  "comment.create": <MessageSquare aria-hidden className="size-4" />,
  "attachment.upload": <Camera aria-hidden className="size-4" />,
  "inspection.start": <ClipboardCheck aria-hidden className="size-4" />,
  "inspection.answer": <ClipboardCheck aria-hidden className="size-4" />,
  "inspection.complete": <ClipboardCheck aria-hidden className="size-4" />,
  "floor.start": <Timer aria-hidden className="size-4" />,
  "floor.pause": <Timer aria-hidden className="size-4" />,
  "floor.stop_reason": <MessageSquare aria-hidden className="size-4" />,
  "floor.report": <Package aria-hidden className="size-4" />,
  "floor.finish": <CheckCheck aria-hidden className="size-4" />,
  "floor.step": <ClipboardCheck aria-hidden className="size-4" />,
  "floor.end_shift": <Timer aria-hidden className="size-4" />,
  "instruction.photo": <Camera aria-hidden className="size-4" />,
  "instruction.answer": <ClipboardCheck aria-hidden className="size-4" />,
  "instruction.finish": <CheckCheck aria-hidden className="size-4" />,
  "service.move": <MoveRight aria-hidden className="size-4" />,
  "service.work": <MessageSquare aria-hidden className="size-4" />,
  "service.part": <Package aria-hidden className="size-4" />,
  "service.time": <Timer aria-hidden className="size-4" />,
  "service.complete": <CheckCheck aria-hidden className="size-4" />,
  "stock.issue": <PackageMinus aria-hidden className="size-4" />,
  "stock.return": <PackagePlus aria-hidden className="size-4" />,
  "stock.move": <MoveRight aria-hidden className="size-4" />,
  "stock.count": <ScanBarcode aria-hidden className="size-4" />,
  "stock.pick": <PackageCheck aria-hidden className="size-4" />,
  "stock.receipt": <PackagePlus aria-hidden className="size-4" />,
};

export function OutboxKindLabel({ kind }: { kind: OutboxKind }) {
  const { t } = useTranslation();
  switch (kind) {
    case "task.create":
      return <>{t("offline:outbox.kinds.taskCreate")}</>;
    case "task.status":
      return <>{t("offline:outbox.kinds.taskStatus")}</>;
    case "comment.create":
      return <>{t("offline:outbox.kinds.commentCreate")}</>;
    case "attachment.upload":
      return <>{t("offline:outbox.kinds.attachmentUpload")}</>;
    case "inspection.start":
      return <>{t("offline:outbox.kinds.inspectionStart")}</>;
    case "inspection.answer":
      return <>{t("offline:outbox.kinds.inspectionAnswer")}</>;
    case "inspection.complete":
      return <>{t("offline:outbox.kinds.inspectionComplete")}</>;
    case "floor.start":
      return <>{t("offline:outbox.kinds.floorStart")}</>;
    case "floor.pause":
      return <>{t("offline:outbox.kinds.floorPause")}</>;
    case "floor.stop_reason":
      return <>{t("offline:outbox.kinds.floorStopReason")}</>;
    case "floor.report":
      return <>{t("offline:outbox.kinds.floorReport")}</>;
    case "floor.finish":
      return <>{t("offline:outbox.kinds.floorFinish")}</>;
    case "floor.step":
      return <>{t("offline:outbox.kinds.floorStep")}</>;
    case "floor.end_shift":
      return <>{t("offline:outbox.kinds.floorEndShift")}</>;
    case "instruction.photo":
      return <>{t("offline:outbox.kinds.instructionPhoto")}</>;
    case "instruction.answer":
      return <>{t("offline:outbox.kinds.instructionAnswer")}</>;
    case "instruction.finish":
      return <>{t("offline:outbox.kinds.instructionFinish")}</>;
    case "service.move":
      return <>{t("offline:outbox.kinds.serviceMove")}</>;
    case "service.work":
      return <>{t("offline:outbox.kinds.serviceWork")}</>;
    case "service.part":
      return <>{t("offline:outbox.kinds.servicePart")}</>;
    case "service.time":
      return <>{t("offline:outbox.kinds.serviceTime")}</>;
    case "service.complete":
      return <>{t("offline:outbox.kinds.serviceComplete")}</>;
    case "stock.issue":
      return <>{t("offline:outbox.kinds.stockIssue")}</>;
    case "stock.return":
      return <>{t("offline:outbox.kinds.stockReturn")}</>;
    case "stock.move":
      return <>{t("offline:outbox.kinds.stockMove")}</>;
    case "stock.count":
      return <>{t("offline:outbox.kinds.stockCount")}</>;
    case "stock.pick":
      return <>{t("offline:outbox.kinds.stockPick")}</>;
    case "stock.receipt":
      return <>{t("offline:outbox.kinds.stockReceipt")}</>;
  }
}

/**
 * A stock write the server refused on replay: what was there when it was
 * saved has changed since (taken, moved, counted or received by someone
 * else), so the person decides again.
 */
export function isStockConflict(item: OutboxItem): boolean {
  return (
    item.kind.startsWith("stock.") &&
    item.state === "attention" &&
    item.error?.status !== null &&
    item.error?.status !== undefined &&
    item.error.status >= 400 &&
    item.error.status < 500 &&
    item.error.status !== 403 &&
    item.error.status !== 404
  );
}

/** The sync state, in words and with an icon (never colour alone). */
export function OutboxStateBadge({ state }: { state: OutboxState }) {
  const { t } = useTranslation();
  switch (state) {
    case "waiting":
      return (
        <Badge variant="secondary">
          <Clock aria-hidden />
          {t("offline:outbox.states.waiting")}
        </Badge>
      );
    case "syncing":
      return (
        <Badge variant="info">
          <Loader2 aria-hidden className="motion-safe:animate-spin" />
          {t("offline:outbox.states.syncing")}
        </Badge>
      );
    case "synced":
      return (
        <Badge variant="success">
          <CheckCircle2 aria-hidden />
          {t("offline:outbox.states.synced")}
        </Badge>
      );
    case "attention":
      return (
        <Badge variant="warning">
          <AlertTriangle aria-hidden />
          {t("offline:outbox.states.attention")}
        </Badge>
      );
  }
}

function OutboxRow({
  item,
  onDiscard,
}: {
  item: OutboxItem;
  onDiscard: (item: OutboxItem) => void;
}) {
  const { t, i18n } = useTranslation();
  const [retrying, setRetrying] = useState(false);
  const blocker = item.state === "waiting" ? blockerOfChange(item) : null;
  const time = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "short",
    timeStyle: "short",
  }).format(item.createdAt);

  return (
    <li
      className="space-y-2 rounded-lg border bg-card p-3"
      data-state={item.state}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-muted-foreground">
          {KIND_ICON[item.kind]}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-xs">
            <OutboxKindLabel kind={item.kind} />
            {" · "}
            <time dateTime={new Date(item.createdAt).toISOString()}>
              {time}
            </time>
          </p>
          <p className="line-clamp-2 break-words text-sm">{item.summary}</p>
        </div>
        <OutboxStateBadge state={item.state} />
      </div>

      {blocker && (
        <p className="text-muted-foreground text-xs">
          {t("offline:outbox.waitingFor")}
        </p>
      )}
      {isStockConflict(item) && (
        <p className="font-medium text-sm">
          {t("offline:outbox.stockConflict")}
        </p>
      )}
      {item.error && item.state !== "synced" && (
        <p
          className={
            item.state === "attention"
              ? "rounded-md bg-warning/8 px-2 py-1.5 text-sm text-warning-foreground"
              : "text-muted-foreground text-xs"
          }
        >
          {item.error.message
            ? t("offline:outbox.serverSaid", { reason: item.error.message })
            : t("offline:outbox.noAnswer")}
        </p>
      )}

      {item.state === "attention" && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            className="h-11 min-w-24"
            onClick={() => onDiscard(item)}
          >
            {t("offline:outbox.discard")}
          </Button>
          <Button
            className="h-11 min-w-24"
            loading={retrying}
            onClick={async () => {
              setRetrying(true);
              try {
                await retryChange(item.id);
              } finally {
                setRetrying(false);
              }
            }}
          >
            {item.error?.warnings
              ? t("offline:outbox.sendAnyway")
              : t("offline:outbox.retry")}
          </Button>
        </div>
      )}
      {item.state === "waiting" && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            className="h-11 text-muted-foreground"
            onClick={() => onDiscard(item)}
          >
            {t("offline:outbox.discard")}
          </Button>
        </div>
      )}
    </li>
  );
}

function DiscardDialog({
  item,
  onClose,
}: {
  item: OutboxItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const dependents = item ? dependentsOfChange(item.id).length : 0;
  return (
    <AlertDialog
      open={Boolean(item)}
      onOpenChange={(open) => !open && onClose()}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("offline:outbox.discardTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("offline:outbox.discardBody")}
            {dependents > 0 && (
              <>
                {" "}
                {t("offline:outbox.discardDependents", { count: dependents })}
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {t("offline:outbox.cancel")}
          </AlertDialogClose>
          <Button
            variant="destructive"
            loading={busy}
            onClick={async () => {
              if (!item) return;
              setBusy(true);
              try {
                await discardChange(item.id);
              } finally {
                setBusy(false);
                onClose();
              }
            }}
          >
            {t("offline:outbox.discardConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function OutboxList() {
  const { t } = useTranslation();
  const { items } = useOfflineTasks();
  const [discarding, setDiscarding] = useState<OutboxItem | null>(null);
  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground text-sm">
        {t("offline:outbox.empty")}
      </p>
    );
  }
  return (
    <>
      <ol className="space-y-2" aria-label={t("offline:outbox.title")}>
        {items.map((item) => (
          <OutboxRow key={item.id} item={item} onDiscard={setDiscarding} />
        ))}
      </ol>
      <DiscardDialog item={discarding} onClose={() => setDiscarding(null)} />
    </>
  );
}

export function OutboxPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { items, online, needsSignIn } = useOfflineTasks();
  const [syncing, setSyncing] = useState(false);
  const pending = items.some(
    (item) => item.state === "waiting" || item.state === "syncing",
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="w-full max-w-md">
        <SheetHeader>
          <SheetTitle>{t("offline:outbox.title")}</SheetTitle>
          <SheetDescription>{t("offline:outbox.description")}</SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-3">
          {needsSignIn && (
            <p className="rounded-md bg-warning/8 px-3 py-2 text-sm text-warning-foreground">
              {t("offline:indicator.signIn")}
            </p>
          )}
          {pending && (
            <Button
              className="h-11 w-full"
              variant="outline"
              loading={syncing}
              disabled={!online && !navigator.onLine}
              onClick={async () => {
                setSyncing(true);
                try {
                  await syncNow();
                } finally {
                  setSyncing(false);
                }
              }}
            >
              {t("offline:outbox.syncNow")}
            </Button>
          )}
          <OutboxList />
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
