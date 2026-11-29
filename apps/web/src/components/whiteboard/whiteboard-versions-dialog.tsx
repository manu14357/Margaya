import { History, Save, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import {
  useDeleteWhiteboardVersion,
  useRestoreWhiteboardVersion,
  useSaveWhiteboardVersion,
} from "@/hooks/mutations/whiteboard/use-whiteboard-version-mutations";
import { useWhiteboardVersions } from "@/hooks/queries/whiteboard/use-whiteboard-versions";
import { cn } from "@/lib/cn";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import {
  whiteboardPreviewUrl,
  whiteboardVersionPreviewUrl,
} from "@/lib/whiteboards/whiteboard-paths";
import type { Whiteboard, WhiteboardVersion } from "@/types/whiteboard";

type Member = { name: string; image: string | null } | null;

type WhiteboardVersionsDialogProps = {
  board: Whiteboard;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Saving and restoring: the board is editable for me right now. */
  canEdit: boolean;
  getMember: (userId: string) => Member;
};

const NAME_LIMIT = 100;

const KIND_KEYS = {
  auto: "whiteboards:versions.kind.auto",
  manual: "whiteboards:versions.kind.manual",
  restore: "whiteboards:versions.kind.restore",
} as const satisfies Record<WhiteboardVersion["kind"], string>;

const entryClass = (selected: boolean) =>
  cn(
    "flex w-full min-w-0 items-start gap-3 rounded-lg p-2 text-start outline-none transition-colors duration-150 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none pointer-coarse:min-h-11",
    selected && "bg-accent hover:bg-accent",
  );

/** A preview image that shows a skeleton until it loads, and says when it can't. */
function PreviewImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new image starts over
  useEffect(() => setState("loading"), [src]);
  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-md border border-border/80 bg-muted/40",
        className,
      )}
    >
      {state === "loading" && (
        <Skeleton
          aria-hidden="true"
          className="absolute inset-0 rounded-none"
        />
      )}
      {state === "error" ? (
        <p className="px-3 text-center text-muted-foreground text-xs">
          {t("whiteboards:versions.previewError")}
        </p>
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState("ready")}
          onError={() => setState("error")}
          className={cn(
            "size-full object-contain",
            state !== "ready" && "opacity-0",
          )}
        />
      )}
    </div>
  );
}

function SaveVersionForm({
  whiteboardId,
  onDone,
}: {
  whiteboardId: string;
  onDone: (versionId: string | null) => void;
}) {
  const { t } = useTranslation();
  const save = useSaveWhiteboardVersion();
  const [name, setName] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { whiteboardId, name: name.trim() || null },
      {
        onSuccess: (version) => {
          toast.success(t("whiteboards:versions.saved"));
          onDone(version.id);
        },
        onError: (error) =>
          toast.error(
            pageErrorMessage(error) ?? t("whiteboards:versions.saveError"),
          ),
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <Input
        autoFocus
        value={name}
        maxLength={NAME_LIMIT}
        onChange={(event) => setName(event.target.value)}
        placeholder={t("whiteboards:versions.namePlaceholder")}
        aria-label={t("whiteboards:versions.nameLabel")}
        className="min-w-0 flex-1 basis-48"
      />
      <Button type="submit" size="sm" loading={save.isPending}>
        {t("whiteboards:versions.saveConfirm")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={save.isPending}
        onClick={() => onDone(null)}
      >
        {t("whiteboards:versions.cancel")}
      </Button>
    </form>
  );
}

/**
 * The board's version history: the current board, then saved versions
 * newest first, each with a preview. Picking one shows it large, with a
 * switch to compare it against the board as it is now, and Restore.
 */
export default function WhiteboardVersionsDialog({
  board,
  open,
  onOpenChange,
  canEdit,
  getMember,
}: WhiteboardVersionsDialogProps) {
  const { t, i18n } = useTranslation();
  const versions = useWhiteboardVersions(board.id, { enabled: open });
  const restore = useRestoreWhiteboardVersion();
  const remove = useDeleteWhiteboardVersion();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showing, setShowing] = useState<"version" | "current">("version");
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Busts the browser's copy of the current preview each time it opens.
  const [openedAt, setOpenedAt] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setOpenedAt(Date.now());
    setSaving(false);
  }, [open]);

  const list = versions.data ?? [];
  const selected = list.find((version) => version.id === selectedId) ?? null;
  // A version deleted (here or elsewhere) drops the selection.
  useEffect(() => {
    if (selectedId && versions.data && !selected) setSelectedId(null);
  }, [selected, selectedId, versions.data]);

  const nameOf = (userId: string | null) =>
    (userId ? getMember(userId)?.name : null) ??
    t("whiteboards:list.unknownUser");
  const currentUrl = `${whiteboardPreviewUrl(board.id, board.contentVersion)}&at=${openedAt}`;
  const showCurrent = !selected || showing === "current";

  const select = (versionId: string | null) => {
    setSelectedId(versionId);
    setShowing("version");
  };

  const handleRestore = () => {
    if (!selected) return;
    restore.mutate(
      { whiteboardId: board.id, versionId: selected.id },
      {
        onSuccess: (result) => {
          toast.success(
            result.restored
              ? t("whiteboards:versions.restored")
              : t("whiteboards:versions.restoredNothing"),
          );
          setConfirmOpen(false);
          setOpenedAt(Date.now());
          select(null);
        },
        onError: (error) =>
          toast.error(
            pageErrorMessage(error) ?? t("whiteboards:versions.restoreError"),
          ),
      },
    );
  };

  const handleDelete = () => {
    if (!selected) return;
    remove.mutate(
      { whiteboardId: board.id, versionId: selected.id },
      {
        onSuccess: () => {
          toast.success(t("whiteboards:versions.deleted"));
          select(null);
        },
        onError: (error) =>
          toast.error(
            pageErrorMessage(error) ?? t("whiteboards:versions.deleteError"),
          ),
      },
    );
  };

  const versionLabel = (version: WhiteboardVersion) =>
    version.kind === "manual" && version.name
      ? version.name
      : formatDateTime(version.savedAt, i18n.language);

  const renderList = () => {
    if (versions.isPending) {
      return (
        <div className="space-y-2 p-2" aria-hidden="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      );
    }
    if (versions.isError && list.length === 0) {
      return (
        <div className="flex flex-col items-start gap-2 p-3" role="alert">
          <p className="text-muted-foreground text-sm">
            {t("whiteboards:versions.loadError")}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void versions.refetch()}
          >
            {t("whiteboards:list.retry")}
          </Button>
        </div>
      );
    }
    return (
      <ol aria-label={t("whiteboards:versions.title")} className="space-y-1">
        <li>
          <button
            type="button"
            className={entryClass(!selected)}
            aria-current={!selected ? "true" : undefined}
            onClick={() => select(null)}
          >
            <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-md border border-border/80 bg-muted/40">
              <History
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium text-sm">
                {t("whiteboards:versions.current")}
              </span>
              <span className="text-muted-foreground text-xs">
                {t("whiteboards:versions.currentHint")}
              </span>
            </span>
          </button>
        </li>
        {list.length === 0 && (
          <li className="px-2 py-3 text-muted-foreground text-xs">
            {t("whiteboards:versions.empty")}
          </li>
        )}
        {list.map((version) => {
          const isSelected = version.id === selected?.id;
          const others = version.contributorIds.filter(
            (id) => id !== version.createdById,
          ).length;
          return (
            <li key={version.id}>
              <button
                type="button"
                className={entryClass(isSelected)}
                aria-current={isSelected ? "true" : undefined}
                onClick={() => select(version.id)}
              >
                <PreviewImage
                  src={whiteboardVersionPreviewUrl(board.id, version.id)}
                  alt=""
                  className="h-12 w-16 shrink-0"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-medium text-sm tabular-nums">
                    {versionLabel(version)}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground text-xs">
                    <Badge
                      variant={version.kind === "auto" ? "outline" : "info"}
                      className="shrink-0"
                    >
                      {t(KIND_KEYS[version.kind])}
                    </Badge>
                    <span className="truncate">
                      {nameOf(version.createdById)}
                      {others > 0 &&
                        ` ${t("whiteboards:versions.others", { count: others })}`}
                    </span>
                  </span>
                  {version.kind === "manual" && version.name && (
                    <time
                      dateTime={version.savedAt}
                      className="text-[11px] text-muted-foreground tabular-nums"
                    >
                      {formatDateTime(version.savedAt, i18n.language)}
                    </time>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    );
  };

  const restoredFrom =
    selected?.kind === "restore" && selected.restoredFromId
      ? list.find((version) => version.id === selected.restoredFromId)
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        className="h-[min(88vh,760px)] max-w-5xl"
        bottomStickOnMobile={false}
      >
        <DialogHeader className="gap-3 pb-3">
          <DialogTitle>{t("whiteboards:versions.title")}</DialogTitle>
          <DialogDescription>
            {t("whiteboards:versions.description")}
          </DialogDescription>
          {canEdit &&
            (saving ? (
              <SaveVersionForm
                whiteboardId={board.id}
                onDone={(versionId) => {
                  setSaving(false);
                  if (versionId) select(versionId);
                }}
              />
            ) : (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setSaving(true)}
                >
                  <Save aria-hidden="true" className="size-3.5" />
                  {t("whiteboards:versions.save")}
                </Button>
              </div>
            ))}
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col border-border/80 border-t md:flex-row">
          <div className="max-h-[38%] shrink-0 overflow-y-auto border-border/80 border-b p-2 md:max-h-none md:w-80 md:border-e md:border-b-0">
            {renderList()}
          </div>
          <section
            aria-label={t("whiteboards:versions.previewRegion")}
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4"
          >
            <div className="flex min-h-9 flex-wrap items-center gap-2">
              {selected ? (
                <>
                  <ToggleGroup
                    size="sm"
                    variant="outline"
                    aria-label={t("whiteboards:versions.compare")}
                    value={[showing]}
                    onValueChange={(values) => {
                      const next = values[0];
                      if (next === "version" || next === "current") {
                        setShowing(next);
                      }
                    }}
                  >
                    <Toggle value="version">
                      {t("whiteboards:versions.showVersion")}
                    </Toggle>
                    <Toggle value="current">
                      {t("whiteboards:versions.showCurrent")}
                    </Toggle>
                  </ToggleGroup>
                  <span className="ms-auto flex items-center gap-2">
                    {selected.canDelete && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1.5 text-muted-foreground"
                        loading={remove.isPending}
                        onClick={handleDelete}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                        {t("whiteboards:versions.delete")}
                      </Button>
                    )}
                    {canEdit && (
                      <Button size="sm" onClick={() => setConfirmOpen(true)}>
                        {t("whiteboards:versions.restore")}
                      </Button>
                    )}
                  </span>
                </>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {t("whiteboards:versions.selectHint")}
                </p>
              )}
            </div>
            {selected && (
              <p className="text-muted-foreground text-xs">
                {restoredFrom
                  ? t("whiteboards:versions.restoredFrom", {
                      date: formatDateTime(restoredFrom.savedAt, i18n.language),
                    })
                  : t("whiteboards:versions.asOf", {
                      date: formatDateTime(selected.savedAt, i18n.language),
                      relative: formatRelativeTime(
                        selected.savedAt,
                        i18n.language,
                      ),
                    })}
                {" · "}
                {t("whiteboards:versions.elements", {
                  count: selected.elementCount,
                })}
              </p>
            )}
            <PreviewImage
              key={showCurrent ? "current" : selected?.id}
              src={
                showCurrent || !selected
                  ? currentUrl
                  : whiteboardVersionPreviewUrl(board.id, selected.id)
              }
              alt={
                showCurrent || !selected
                  ? t("whiteboards:versions.currentAlt")
                  : t("whiteboards:versions.previewAlt", {
                      date: formatDateTime(selected.savedAt, i18n.language),
                    })
              }
              className="min-h-48 flex-1"
            />
            <p className="text-muted-foreground text-xs">
              {canEdit
                ? t("whiteboards:versions.imagesNote")
                : t("whiteboards:versions.readOnlyHint")}
            </p>
          </section>
        </div>

        <AlertDialog
          open={confirmOpen}
          onOpenChange={(next) => !restore.isPending && setConfirmOpen(next)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("whiteboards:versions.restoreConfirmTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("whiteboards:versions.restoreConfirmDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button
                variant="outline"
                disabled={restore.isPending}
                onClick={() => setConfirmOpen(false)}
              >
                {t("whiteboards:versions.cancel")}
              </Button>
              <Button loading={restore.isPending} onClick={handleRestore}>
                {restore.isPending
                  ? t("whiteboards:versions.restoring")
                  : t("whiteboards:versions.restore")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}
