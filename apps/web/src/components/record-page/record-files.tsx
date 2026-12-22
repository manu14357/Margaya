import { FileTypeIcon, fileTypeLabel } from "@margaya/file-preview";
import { Link } from "@tanstack/react-router";
import {
  Download,
  Eye,
  Files,
  ImageIcon,
  Lock,
  type LucideIcon,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Trash2,
  Upload,
} from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  RecordFileReader,
  type RecordFileReading,
} from "@/components/ai-extract/read-document";
import { useFilePreview } from "@/components/file-preview/file-preview-dialog";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import TaskAttachmentDropZone from "@/components/task/task-attachment-drop-zone";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  RecordFile,
  RecordFileRef,
} from "@/fetchers/record-file/record-files";
import {
  useDeleteRecordFile,
  useUpdateRecordFile,
  useUploadRecordFile,
} from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { fileDownloadLinkProps } from "@/lib/file-download";
import { resolveFileUrl } from "@/lib/file-preview";
import { formatRelativeTime } from "@/lib/format";
import { formatBytes } from "@/lib/format-bytes";
import { isPictureFile, recordPreviewFile } from "@/lib/record-files/preview";
import { pictureToThumbnail } from "@/lib/record-files/thumbnail";
import { toast } from "@/lib/toast";
import { uploadFilesWithProgress } from "@/lib/upload-files";
import { RecordFileDetailsDialog } from "./record-file-details-dialog";
import { useRecordFileLabels } from "./record-file-labels";
import { useSaveRecordThumbnail } from "./use-record-thumbnail";

// The files of one app record (an item's drawings and models, a document's
// PDFs): upload by button or drop, preview (3D and CAD included), details
// (role, printed revision, released, restriction roles) and delete. The API
// decides what this person may do; `canEdit` only hides the controls.

export type RecordFilesProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** The page's own view of edit rights; the API's answer narrows it. */
  canEdit?: boolean;
  /**
   * Called with a new thumbnail file (a 3D view or a picture). The record
   * stores its id (items: PATCH thumbnailFileId); without it there is no
   * thumbnail action.
   */
  onThumbnailSet?: (file: RecordFile) => void | Promise<void>;
  /** The section's heading; "Files" when left out. */
  title?: string;
  /** Among other sections: one line instead of the large empty state. */
  compact?: boolean;
  /**
   * What the record's app adds to a file: a mark on its row and an entry in
   * its menu ("Share with customer"). Null leaves the file as it is.
   */
  extraOf?: (file: RecordFile) => RecordFileExtra | null;
};

export type RecordFileExtra = {
  mark?: ReactNode;
  action?: { label: string; icon: LucideIcon; onSelect: () => void };
};

function FileRow({
  file,
  extra,
  read,
  canEdit,
  canThumbnail,
  onPreview,
  onDetails,
  onThumbnail,
  onDelete,
}: {
  file: RecordFile;
  extra: RecordFileExtra | null;
  /** "Read with AI", when this file can become a draft here. */
  read: RecordFileExtra["action"] | null;
  canEdit: boolean;
  canThumbnail: boolean;
  onPreview: () => void;
  onDetails: () => void;
  onThumbnail: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const labels = useRecordFileLabels();
  const preview = recordPreviewFile(file);
  const download = preview
    ? fileDownloadLinkProps(preview.url, file.fileName)
    : null;
  const type = fileTypeLabel({ name: file.fileName, mimeType: file.mimeType });
  const editable = canEdit && file.canEdit;
  const actionsLabel = t("recordFiles:row.actions", { name: file.fileName });

  return (
    <li className="flex min-w-0 items-center gap-2 px-3 py-2 hover:bg-accent/40 sm:px-4">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:items-center"
        aria-label={t("common:filePreview.previewFile", {
          name: file.fileName,
        })}
        disabled={!preview}
        onClick={onPreview}
      >
        <FileTypeIcon name={file.fileName} mimeType={file.mimeType} size={28} />
        <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <span className="line-clamp-2 min-w-0 break-words font-medium [overflow-wrap:anywhere] text-[13px] text-foreground leading-[18px] sm:line-clamp-1 sm:flex-1">
            {file.fileName}
          </span>
          <span className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden text-muted-foreground text-xs sm:shrink-0">
            <Badge variant="outline" size="sm">
              {labels.role(file.role)}
            </Badge>
            {file.revisionLabel && (
              <Badge variant="secondary" size="sm">
                {t("recordFiles:row.revision", { label: file.revisionLabel })}
              </Badge>
            )}
            {file.released && (
              <Badge variant="success" size="sm">
                <Lock aria-hidden />
                {t("recordFiles:row.released")}
              </Badge>
            )}
            {(file.readRoles.length > 0 || file.writeRoles.length > 0) && (
              <Badge variant="warning" size="sm">
                {t("recordFiles:row.restricted")}
              </Badge>
            )}
            {extra?.mark}
            <span className="truncate tabular-nums">
              {[type, formatBytes(file.size)].filter(Boolean).join(" · ")}
            </span>
            <span aria-hidden className="hidden sm:inline">
              ·
            </span>
            <time
              dateTime={String(file.createdAt)}
              className="hidden shrink-0 sm:inline"
            >
              {formatRelativeTime(file.createdAt)}
            </time>
          </span>
        </span>
      </button>
      {download && (
        <a
          {...download}
          href={download.href}
          aria-label={t("common:files.download", { name: file.fileName })}
          title={t("recordFiles:row.download")}
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        >
          <Download aria-hidden className="size-3.5" />
        </a>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={actionsLabel}
              title={actionsLabel}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end" className="min-w-44">
          <MenuItem disabled={!preview} onClick={onPreview}>
            <Eye aria-hidden />
            {t("recordFiles:row.preview")}
          </MenuItem>
          {editable && (
            <MenuItem onClick={onDetails}>
              <Pencil aria-hidden />
              {t("recordFiles:row.details")}
            </MenuItem>
          )}
          {extra?.action && (
            <MenuItem onClick={extra.action.onSelect}>
              <extra.action.icon aria-hidden />
              {extra.action.label}
            </MenuItem>
          )}
          {read && (
            <MenuItem onClick={read.onSelect}>
              <read.icon aria-hidden />
              {read.label}
            </MenuItem>
          )}
          {canThumbnail && isPictureFile(file) && (
            <MenuItem onClick={onThumbnail}>
              <ImageIcon aria-hidden />
              {t("recordFiles:row.useAsThumbnail")}
            </MenuItem>
          )}
          {editable && (
            <>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={file.released}
                onClick={onDelete}
              >
                <Trash2 aria-hidden />
                {file.released
                  ? t("recordFiles:row.deleteReleased")
                  : t("recordFiles:row.delete")}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </li>
  );
}

export function RecordFiles(props: RecordFilesProps) {
  return (
    <RecordFileReader
      workspaceId={props.workspaceId}
      recordType={props.recordType}
    >
      {(reader) => <RecordFilesView {...props} reader={reader} />}
    </RecordFileReader>
  );
}

function RecordFilesView({
  workspaceId,
  recordType,
  recordId,
  canEdit = true,
  onThumbnailSet,
  title,
  compact = false,
  extraOf,
  reader,
}: RecordFilesProps & { reader: RecordFileReading }) {
  const { t } = useTranslation();
  const headingId = useId();
  const ref: RecordFileRef = { workspaceId, recordType, recordId };
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<RecordFile | null>(null);
  const [deleting, setDeleting] = useState<RecordFile | null>(null);
  const { data, isLoading, isError, refetch } = useRecordFiles(ref);
  const upload = useUploadRecordFile(ref);
  const update = useUpdateRecordFile(ref);
  const remove = useDeleteRecordFile(ref);
  const preview = useFilePreview();
  const saveThumbnail = useSaveRecordThumbnail(ref, onThumbnailSet);

  const editable = canEdit && Boolean(data?.canEdit);
  const canThumbnail = editable && Boolean(onThumbnailSet);
  // Thumbnails are the record's picture, not files people attached.
  const files = (data?.files ?? []).filter((file) => file.kind !== "thumbnail");

  const openPreview = (file: RecordFile) => {
    const entries = files.flatMap((entry) => {
      const previewFile = recordPreviewFile(entry);
      return previewFile ? [{ id: entry.id, file: previewFile }] : [];
    });
    const index = entries.findIndex((entry) => entry.id === file.id);
    if (index < 0) return;
    preview.open(
      entries.map((entry) => entry.file),
      index,
      canThumbnail
        ? { onCaptureThumbnail: (_file, image) => saveThumbnail(image) }
        : {},
    );
  };

  const pictureAsThumbnail = async (file: RecordFile) => {
    const url = resolveFileUrl(file.url);
    if (!url) return;
    try {
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      await saveThumbnail(await pictureToThumbnail(await response.blob()));
    } catch (caught) {
      toast.error(errorText(caught, t("recordFiles:toast.thumbnailFailed")));
    }
  };

  const addFiles = (picked: File[]) => {
    if (!editable || picked.length === 0) return;
    void uploadFilesWithProgress({
      files: picked,
      t,
      upload: (file, signal, onProgress) =>
        upload.mutateAsync({ file, signal, onProgress }),
      successMessage: (results) =>
        t("recordFiles:toast.uploaded", { count: results.length }),
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const file = deleting;
    remove.mutate(file.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("recordFiles:toast.deleted"));
      },
      onError: (caught) =>
        toast.error(errorText(caught, t("recordFiles:toast.deleteFailed"))),
    });
  };

  const uploadLabel = t("recordFiles:upload");
  const libraryLabel = t("recordFiles:library");
  const actions = (
    <>
      <Button
        size="xs"
        variant="ghost"
        className="gap-1"
        aria-label={libraryLabel}
        title={libraryLabel}
        render={
          <Link
            to="/dashboard/workspace/$workspaceId/files"
            params={{ workspaceId }}
          />
        }
      >
        <Files aria-hidden className="size-3" />
        <span className="hidden sm:inline">{libraryLabel}</span>
      </Button>
      {editable && (
        <Button
          size="xs"
          variant="outline"
          className="gap-1"
          aria-label={uploadLabel}
          title={uploadLabel}
          onClick={() => inputRef.current?.click()}
        >
          <Upload aria-hidden className="size-3" />
          <span className="hidden sm:inline">{uploadLabel}</span>
        </Button>
      )}
    </>
  );

  let body: ReactNode;
  if (isLoading) {
    body = <RowsSkeleton rows={3} />;
  } else if (isError) {
    body = <LoadError onRetry={() => void refetch()} />;
  } else if (files.length === 0 && compact) {
    body = (
      <p className="px-3 py-2.5 text-muted-foreground text-sm">
        {editable
          ? t("recordFiles:empty.descriptionEdit")
          : t("recordFiles:empty.title")}
      </p>
    );
  } else if (files.length === 0) {
    body = (
      <EmptyState
        className="py-10"
        icon={<Paperclip aria-hidden />}
        title={t("recordFiles:empty.title")}
        description={
          editable
            ? t("recordFiles:empty.descriptionEdit")
            : t("recordFiles:empty.description")
        }
        action={
          editable ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => inputRef.current?.click()}
            >
              <Upload aria-hidden />
              {uploadLabel}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    body = (
      <ul
        aria-labelledby={headingId}
        className="divide-y divide-border/60"
        data-testid="record-files-list"
      >
        {files.map((file) => (
          <FileRow
            key={file.id}
            file={file}
            extra={extraOf?.(file) ?? null}
            read={reader.actionFor(file)}
            canEdit={editable}
            canThumbnail={canThumbnail}
            onPreview={() => openPreview(file)}
            onDetails={() => setEditing(file)}
            onThumbnail={() => void pictureAsThumbnail(file)}
            onDelete={() => setDeleting(file)}
          />
        ))}
      </ul>
    );
  }

  return (
    <RecordSection
      id={headingId}
      title={
        <span className="inline-flex items-center gap-2">
          {title ?? t("recordFiles:title")}
          {files.length > 0 && (
            <span className="font-normal text-muted-foreground tabular-nums">
              {files.length}
            </span>
          )}
        </span>
      }
      actions={actions}
    >
      {editable && (
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          data-testid="record-files-input"
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            // Picking the same file again must fire change again.
            event.target.value = "";
            addFiles(picked);
          }}
        />
      )}
      <TaskAttachmentDropZone
        disabled={!editable}
        onFiles={addFiles}
        className="overflow-hidden rounded-md border border-border bg-card"
      >
        {body}
      </TaskAttachmentDropZone>
      {data && editable && (
        <p className="text-muted-foreground text-xs">
          {t("recordFiles:limits", {
            size: formatBytes(data.maxBytes),
            modelSize: formatBytes(data.maxModelBytes),
          })}
        </p>
      )}
      <RecordFileDetailsDialog
        workspaceId={workspaceId}
        file={editing}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        pending={update.isPending}
        onSave={(patch) => {
          if (!editing) return;
          update.mutate(
            { fileId: editing.id, patch },
            {
              onSuccess: () => {
                setEditing(null);
                toast.success(t("recordFiles:toast.saved"));
              },
              onError: (caught) =>
                toast.error(
                  errorText(caught, t("recordFiles:toast.saveFailed")),
                ),
            },
          );
        }}
      />
      <ConfirmDelete
        name={deleting?.fileName ?? ""}
        description={t("recordFiles:deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={confirmDelete}
        pending={remove.isPending}
      />
      {preview.dialog}
      {reader.dialog}
    </RecordSection>
  );
}

export default RecordFiles;
