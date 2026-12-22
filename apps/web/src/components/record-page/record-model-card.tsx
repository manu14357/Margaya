import "@margaya/file-preview/styles.css";
import "@/components/file-preview/file-preview.css";
import { ModelViewer } from "@margaya/file-preview";
import type { TFunction } from "i18next";
import {
  Box,
  Download,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Replace,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import {
  ConfirmDelete,
  errorText,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import TaskAttachmentDropZone from "@/components/task/task-attachment-drop-zone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  RecordFile,
  RecordFileModel,
  RecordFileRef,
} from "@/fetchers/record-file/record-files";
import {
  useConvertRecordFileModel,
  useDeleteRecordFile,
  useUpdateRecordFile,
  useUploadRecordFile,
} from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/cn";
import { fileDownloadLinkProps } from "@/lib/file-download";
import { resolveFileUrl } from "@/lib/file-preview";
import { formatBytes } from "@/lib/format-bytes";
import {
  isModelFile,
  modelFilesOf,
  modelViewerSource,
  recordPreviewFile,
  shownModelFile,
} from "@/lib/record-files/preview";
import { toast } from "@/lib/toast";
import { isAbortError, uploadFailureMessage } from "@/lib/upload-files";
import { useSaveRecordThumbnail } from "./use-record-thumbnail";

// A record's 3D model, shown on its page instead of behind a file row: drop
// a CAD or mesh file, follow its upload, and turn the model the server made
// of it. The models are the record's ordinary files, so the Files list,
// permissions and release rules apply to them unchanged.

export type RecordModelCardProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** The page's own view of edit rights; the API's answer narrows it. */
  canEdit?: boolean;
  /** Offers "Use as thumbnail": keeps the new picture's id on the record. */
  onThumbnailSet?: (file: RecordFile) => void | Promise<void>;
  /** The model picked by the page; without it the card keeps its own pick. */
  shownId?: string | null;
  onShownChange?: (fileId: string) => void;
  /** For a page about the model: taller, and with its parts open. */
  large?: boolean;
};

type ModelUpload = {
  file: File;
  /** The model this one takes the place of. */
  replaces: RecordFile | null;
  /** Share of the bytes sent, 0 to 100. */
  percent: number;
  error: string | null;
};

function downloadLink(url: string | null, name: string) {
  const resolved = url && resolveFileUrl(url);
  return resolved ? fileDownloadLinkProps(resolved, name) : null;
}

function measuresOf(model: RecordFileModel | null) {
  if (!model?.size) return null;
  const [x = 0, y = 0, z = 0] = model.size;
  return {
    size: [x, y, z] as [number, number, number],
    area: model.area,
    volume: model.volume,
  };
}

function failureText(reason: RecordFileModel["reason"], t: TFunction) {
  const texts = {
    too_large: t("recordFiles:model.reasons.too_large"),
    unreadable: t("recordFiles:model.reasons.unreadable"),
    empty: t("recordFiles:model.reasons.empty"),
    missing_parts: t("recordFiles:model.reasons.missing_parts"),
    too_complex: t("recordFiles:model.reasons.too_complex"),
    timeout: t("recordFiles:model.reasons.timeout"),
    storage: t("recordFiles:model.reasons.storage"),
    interrupted: t("recordFiles:model.reasons.interrupted"),
  };
  return texts[reason ?? "unreadable"];
}

function UploadRow({
  upload,
  onCancel,
  onRetry,
  onDismiss,
}: {
  upload: ModelUpload;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const title = t("common:uploads.uploadingFile", {
    filename: upload.file.name,
  });
  if (upload.error) {
    return (
      <div
        role="alert"
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-3 py-2 last:border-b-0"
      >
        <TriangleAlert
          aria-hidden
          className="size-4 shrink-0 text-destructive"
        />
        <p className="min-w-0 flex-1 basis-40 break-words text-sm [overflow-wrap:anywhere]">
          {upload.error}
        </p>
        <span className="flex items-center gap-2">
          <Button size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden />
            {t("recordFiles:model.retry")}
          </Button>
          <Button size="xs" variant="ghost" onClick={onDismiss}>
            {t("recordFiles:model.dismiss")}
          </Button>
        </span>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-3 border-border border-b px-3 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
          <span className="truncate">{title}</span>
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {upload.percent < 100
              ? t("recordFiles:model.progress", { percent: upload.percent })
              : t("recordFiles:model.saving")}
          </span>
        </div>
        <Progress value={upload.percent} aria-label={title} />
      </div>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("common:actions.cancel")}
        title={t("common:actions.cancel")}
        onClick={onCancel}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

function EmptyModel({
  maxBytes,
  onChoose,
}: {
  maxBytes: number;
  onChoose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="flex min-w-0 items-center gap-3 px-3 py-2.5 sm:flex-col sm:gap-2 sm:px-6 sm:py-8 sm:text-center"
      data-testid="record-model-empty"
    >
      <Box
        aria-hidden
        className="size-5 shrink-0 text-muted-foreground sm:size-7"
        strokeWidth={1.5}
      />
      <div className="min-w-0 flex-1 sm:flex-none">
        <p className="font-medium text-sm">
          <span className="sm:hidden">{t("recordFiles:model.addFirst")}</span>
          <span className="hidden sm:inline">
            {t("recordFiles:model.drop")}
          </span>
        </p>
        <p className="hidden text-muted-foreground text-xs sm:block">
          {t("recordFiles:model.formats", { size: formatBytes(maxBytes) })}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="shrink-0 sm:mt-1"
        onClick={onChoose}
      >
        <Upload aria-hidden />
        {t("recordFiles:model.choose")}
      </Button>
    </div>
  );
}

export function RecordModelCard({
  workspaceId,
  recordType,
  recordId,
  canEdit = true,
  onThumbnailSet,
  shownId,
  onShownChange,
  large = false,
}: RecordModelCardProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const ref: RecordFileRef = { workspaceId, recordType, recordId };
  const { data } = useRecordFiles(ref);
  const uploadFile = useUploadRecordFile(ref);
  const updateFile = useUpdateRecordFile(ref);
  const removeFile = useDeleteRecordFile(ref);
  const convert = useConvertRecordFileModel(ref);
  const saveThumbnail = useSaveRecordThumbnail(ref, onThumbnailSet);
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  // On a phone the parts would cover the model.
  const wide = useMediaQuery("(min-width: 1024px)");
  const inputRef = useRef<HTMLInputElement>(null);
  const replacing = useRef<RecordFile | null>(null);
  const aborting = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [ownPick, setOwnPick] = useState<string | null>(null);
  const setChosen = (fileId: string) => {
    setOwnPick(fileId);
    onShownChange?.(fileId);
  };
  const [upload, setUpload] = useState<ModelUpload | null>(null);
  const [removing, setRemoving] = useState<RecordFile | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const models = useMemo(() => modelFilesOf(data?.files), [data?.files]);
  const file = shownModelFile(models, shownId ?? ownPick);
  const editable = canEdit && Boolean(data?.canEdit);

  // The Files section says so when the files can't be read.
  if (!data || (!file && !editable && !upload)) return null;

  /** The new file keeps the old one's role, revision and restrictions. */
  const takePlace = async (next: RecordFile, old: RecordFile) => {
    try {
      await updateFile.mutateAsync({
        fileId: next.id,
        patch: {
          role: old.role,
          revisionLabel: old.revisionLabel,
          readRoles: old.readRoles,
          writeRoles: old.writeRoles,
        },
      });
    } catch (error) {
      // Never leave a restricted model's replacement open to everyone.
      await removeFile.mutateAsync(next.id).catch(() => undefined);
      throw error;
    }
    try {
      await removeFile.mutateAsync(old.id);
      toast.success(t("recordFiles:model.replaced"));
    } catch {
      toast.warning(t("recordFiles:model.replaceKept"));
    }
  };

  const start = async (picked: File, replaces: RecordFile | null) => {
    const controller = new AbortController();
    aborting.current = controller;
    const update = (patch: Partial<ModelUpload>) =>
      setUpload((current) =>
        current?.file === picked ? { ...current, ...patch } : current,
      );
    setUpload({ file: picked, replaces, percent: 0, error: null });
    try {
      if (picked.size > data.maxModelBytes) {
        throw new Error(
          t("common:uploads.tooLarge", {
            filename: picked.name,
            limit: formatBytes(data.maxModelBytes),
          }),
          { cause: "too-large" },
        );
      }
      const stored = await uploadFile.mutateAsync({
        file: picked,
        signal: controller.signal,
        onProgress: (sent) =>
          update({
            percent: Math.min(100, Math.floor((sent / picked.size) * 100)),
          }),
      });
      if (replaces) await takePlace(stored, replaces);
      else toast.success(t("recordFiles:model.added"));
      setChosen(stored.id);
      setUpload(null);
    } catch (error) {
      if (isAbortError(error)) {
        setUpload(null);
        return;
      }
      const message =
        error instanceof Error && error.cause === "too-large"
          ? error.message
          : uploadFailureMessage(error, picked.name, t);
      if (mounted.current) update({ error: message });
      else toast.error(message);
    }
  };

  const addFiles = (picked: File[], replaces: RecordFile | null = null) => {
    if (!editable || (upload && !upload.error)) return;
    const model = picked.find((entry) => isModelFile({ name: entry.name }));
    if (!model) {
      const [other] = picked;
      if (other) {
        toast.error(t("recordFiles:model.notModel", { name: other.name }));
      }
      return;
    }
    if (model.size === 0) {
      toast.error(t("tasks:attachments.toast.empty", { filename: model.name }));
      return;
    }
    void start(model, replaces);
  };

  const choose = (replaces: RecordFile | null = null) => {
    replacing.current = replaces;
    inputRef.current?.click();
  };

  const confirmRemove = () => {
    if (!removing) return;
    removeFile.mutate(removing.id, {
      onSuccess: () => {
        setRemoving(null);
        toast.success(t("recordFiles:model.removed"));
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("recordFiles:toast.deleteFailed"))),
    });
  };

  const prepareAgain = (fileId: string) =>
    convert.mutate(fileId, {
      onError: (caught) =>
        toast.error(errorText(caught, t("recordFiles:model.convertFailed"))),
    });

  const model = file?.model ?? null;
  const preparing = model?.status === "queued" || model?.status === "running";
  const preview = file ? recordPreviewFile(file) : null;
  const busy = upload !== null && upload.error === null;
  const fileEditable = editable && Boolean(file?.canEdit);
  const original = file ? downloadLink(file.url, file.fileName) : null;
  const web = file
    ? downloadLink(
        model?.webUrl ?? null,
        `${file.fileName.replace(/\.[^.]+$/, "")}.glb`,
      )
    : null;
  const sizes =
    file && model?.webSize && model.webSize < file.size
      ? {
          original: formatBytes(file.size),
          web: formatBytes(model.webSize),
        }
      : null;
  const posterUrl = model?.posterUrl ? resolveFileUrl(model.posterUrl) : null;

  const fileMenu = file && (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("recordFiles:model.actions")}
            title={t("recordFiles:model.actions")}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52">
        {original && (
          <MenuItem render={<a {...original} href={original.href} />}>
            <Download aria-hidden />
            {t("recordFiles:model.downloadOriginal")}
          </MenuItem>
        )}
        {web && (
          <MenuItem render={<a {...web} href={web.href} />}>
            <Download aria-hidden />
            {t("recordFiles:model.downloadWeb")}
          </MenuItem>
        )}
        {editable && (
          <>
            <MenuSeparator />
            <MenuItem disabled={busy} onClick={() => choose()}>
              <Plus aria-hidden />
              {t("recordFiles:model.add")}
            </MenuItem>
            {model && (
              <MenuItem
                disabled={preparing || convert.isPending}
                onClick={() => prepareAgain(file.id)}
              >
                <RefreshCw aria-hidden />
                {t("recordFiles:model.convertAgain")}
              </MenuItem>
            )}
          </>
        )}
        {fileEditable && (
          <>
            <MenuItem
              disabled={busy || file.released}
              onClick={() => choose(file)}
            >
              <Replace aria-hidden />
              {t("recordFiles:model.replace")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              disabled={file.released}
              onClick={() => setRemoving(file)}
            >
              <Trash2 aria-hidden />
              {file.released
                ? t("recordFiles:row.deleteReleased")
                : t("recordFiles:model.remove")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );

  return (
    <RecordSection
      id={headingId}
      title={t("recordFiles:model.title")}
      actions={
        file && (
          <>
            {sizes && (
              <Badge
                variant="outline"
                size="sm"
                className="tabular-nums"
                title={t("recordFiles:model.sizesHint", sizes)}
              >
                {t("recordFiles:model.sizes", sizes)}
              </Badge>
            )}
            {fileMenu}
          </>
        )
      }
    >
      {editable && (
        <input
          ref={inputRef}
          type="file"
          hidden
          data-testid="record-model-input"
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            // Picking the same file again must fire change again.
            event.target.value = "";
            addFiles(picked, replacing.current);
          }}
        />
      )}
      <TaskAttachmentDropZone
        disabled={!editable || busy}
        onFiles={(picked) => addFiles(picked)}
        className={
          file || upload
            ? "min-w-0 overflow-hidden rounded-md border border-border bg-card"
            : "min-w-0 rounded-md border border-border border-dashed bg-card"
        }
      >
        {upload && (
          <UploadRow
            upload={upload}
            onCancel={() => aborting.current?.abort()}
            onRetry={() => void start(upload.file, upload.replaces)}
            onDismiss={() => setUpload(null)}
          />
        )}
        {!file && !upload && (
          <EmptyModel maxBytes={data.maxModelBytes} onChoose={() => choose()} />
        )}
        {file && preview && (
          <>
            <div className="flex min-h-10 min-w-0 items-center px-3 py-1">
              {models.length > 1 ? (
                <Select
                  value={file.id}
                  onValueChange={(value) => value && setChosen(String(value))}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-auto min-w-0 max-w-full"
                    aria-label={t("recordFiles:model.pick")}
                  >
                    <SelectValue>{file.fileName}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.fileName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span
                  className="min-w-0 truncate text-[13px]"
                  title={file.fileName}
                >
                  {file.fileName}
                </span>
              )}
            </div>
            <div
              className={cn(
                "border-border border-t",
                large ? "h-[min(40rem,75svh)]" : "h-96 sm:h-112",
              )}
            >
              <ModelViewer
                key={file.id}
                className="margaya-file-preview"
                source={modelViewerSource(preview)}
                poster={posterUrl}
                preparing={preparing}
                measures={measuresOf(model)}
                labels={labels}
                theme={theme}
                startWithParts={large && wide}
                onCaptureThumbnail={
                  editable && onThumbnailSet ? saveThumbnail : undefined
                }
              />
            </div>
            {model?.status === "failed" && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-border border-t px-3 py-2 text-muted-foreground text-xs">
                <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                <p className="min-w-0 flex-1 basis-40">
                  {failureText(model.reason, t)}
                </p>
                {editable && (
                  <Button
                    size="xs"
                    variant="outline"
                    loading={convert.isPending}
                    onClick={() => prepareAgain(file.id)}
                  >
                    {t("recordFiles:model.retry")}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </TaskAttachmentDropZone>
      <ConfirmDelete
        name={removing?.fileName ?? ""}
        description={t("recordFiles:model.removeDescription")}
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        onConfirm={confirmRemove}
        pending={removeFile.isPending}
      />
    </RecordSection>
  );
}
