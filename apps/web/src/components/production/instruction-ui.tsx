import { FileTypeIcon } from "@margaya/file-preview";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import CommentEditor from "@/components/activity/comment-editor";
import { useFilePreview } from "@/components/file-preview/file-preview-dialog";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Badge } from "@/components/ui/badge";
import type {
  InstructionStep,
  InstructionSummary,
  InstructionVersion,
} from "@/fetchers/production/instructions";
import { cn } from "@/lib/cn";
import { embedSourceFor } from "@/lib/embed-providers";
import { resolveFileUrl } from "@/lib/file-preview";
import { isPictureFile, recordPreviewFile } from "@/lib/record-files/preview";

// What every screen of a work instruction shares: its words, its status, and
// how a step's text, pictures and video look.

type Status = InstructionSummary["status"];
type VersionStatus = InstructionVersion["status"];
export type CheckKind = NonNullable<InstructionStep["checkKind"]>;

export const CHECK_KINDS = [
  "pass_fail",
  "number",
  "text",
  "photo",
  "list",
] as const satisfies readonly CheckKind[];

/** The read-only editor without its writing margins. */
const READ_TEXT =
  "margaya-comment-viewer [&_.margaya-comment-editor-content_.ProseMirror]:p-0";
const LARGE_TEXT =
  "[&_.margaya-comment-editor-content_.ProseMirror]:text-lg [&_.margaya-comment-editor-content_.ProseMirror]:leading-relaxed";

export function useInstructionLabels() {
  const { t } = useTranslation();
  return {
    status: {
      draft: t("production:instructions.status.draft"),
      published: t("production:instructions.status.published"),
      archived: t("production:instructions.status.archived"),
    } satisfies Record<Status, string>,
    version: {
      draft: t("production:instructions.status.draft"),
      published: t("production:instructions.status.published"),
      // A newer version took its place.
      archived: t("production:instructions.status.replaced"),
    } satisfies Record<VersionStatus, string>,
    check: {
      pass_fail: t("production:instructions.checks.pass_fail"),
      number: t("production:instructions.checks.number"),
      text: t("production:instructions.checks.text"),
      photo: t("production:instructions.checks.photo"),
      list: t("production:instructions.checks.list"),
    } satisfies Record<CheckKind, string>,
  };
}

const STATUS_DOT: Record<Status, string> = {
  draft: "bg-(--status-unstarted)",
  published: "bg-(--status-completed)",
  archived: "bg-(--status-cancelled)",
};

export function InstructionStatusBadge({
  status,
  label,
}: {
  status: Status;
  /** Instead of the status word, for example "Version 3 · Draft". */
  label?: string;
}) {
  const labels = useInstructionLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {label ?? labels.status[status]}
    </Badge>
  );
}

type Limits = Pick<InstructionStep, "min" | "max" | "unit">;

/** "2 to 5 bar", "At least 2 bar", "At most 5 bar" or null. */
export function useLimits() {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  return ({ min, max, unit }: Limits): string | null => {
    const code = unit ?? undefined;
    if (min !== null && max !== null) {
      return t("production:instructions.checks.range", {
        min: quantity(min),
        max: quantity(max, code),
      });
    }
    if (min !== null) {
      return t("production:instructions.checks.atLeast", {
        min: quantity(min, code),
      });
    }
    if (max !== null) {
      return t("production:instructions.checks.atMost", {
        max: quantity(max, code),
      });
    }
    return null;
  };
}

/** The step's text as the editor shows it, with nothing to edit. */
export function StepText({
  content,
  large = false,
}: {
  content: string;
  large?: boolean;
}) {
  if (!content.trim()) return null;
  return (
    <CommentEditor
      value={content}
      readOnly
      allowFileUploads={false}
      showQuickAttachButton={false}
      showBubbleMenu={false}
      className={cn(READ_TEXT, large && LARGE_TEXT)}
    />
  );
}

/**
 * The step's video: one of the known players on its own player address, the
 * browser's player for a plain video file, and a link for anything else.
 */
export function StepVideo({
  url,
  title,
  className,
}: {
  url: string;
  title: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const source = embedSourceFor(url);
  const label = t("production:instructions.steps.videoTitle", { title });
  const frame = cn(
    "aspect-video w-full rounded-md border border-border bg-black",
    className,
  );
  if (source?.kind === "frame") {
    return (
      <iframe
        src={source.src}
        title={label}
        loading="lazy"
        allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        // The players need their own scripts; nothing else is granted.
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
        className={frame}
      />
    );
  }
  if (source?.kind === "video") {
    return (
      // biome-ignore lint/a11y/useMediaCaption: an outside file has no captions we could name
      <video
        src={source.src}
        aria-label={label}
        controls
        playsInline
        preload="metadata"
        className={frame}
      />
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="inline-flex min-h-8 min-w-0 items-center gap-1.5 self-start text-primary text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11"
    >
      <ExternalLink aria-hidden className="size-4 shrink-0" />
      <span className="truncate">
        {t("production:instructions.steps.video")}
      </span>
    </a>
  );
}

type Media = InstructionStep["media"][number];

/** A step's uploaded media; any of it opens in the file preview. */
export function useMediaPreview(media: readonly Media[]) {
  const preview = useFilePreview();
  const files = media.flatMap((entry) => {
    const file = recordPreviewFile(entry.file);
    return file ? [{ id: entry.file.id, file }] : [];
  });
  return {
    open: (fileId: string) => {
      const index = files.findIndex((entry) => entry.id === fileId);
      if (index >= 0) {
        preview.open(
          files.map((entry) => entry.file),
          index,
        );
      }
    },
    dialog: preview.dialog,
  };
}

/** One uploaded picture, video or file, as large as its box. */
export function StepMedia({
  media,
  title,
  onOpen,
  className,
}: {
  media: Media;
  title: string;
  onOpen: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { file } = media;
  const url = resolveFileUrl(file.url);
  const alt =
    media.caption || t("production:instructions.steps.photoAlt", { title });
  const open = t("production:instructions.steps.openFile", {
    name: file.fileName,
  });
  if (media.kind === "video" && url) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: people upload plain shop-floor clips
      <video
        src={url}
        aria-label={media.caption || file.fileName}
        controls
        playsInline
        preload="metadata"
        className={cn("rounded-md bg-black object-contain", className)}
      />
    );
  }
  if (isPictureFile(file) && url) {
    return (
      <button
        type="button"
        aria-label={open}
        onClick={onOpen}
        className={cn(
          "flex cursor-zoom-in items-center justify-center overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <img
          src={url}
          alt={alt}
          loading="lazy"
          className="max-h-full max-w-full object-contain"
        />
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label={open}
      onClick={onOpen}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-md border border-border bg-card p-4 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <FileTypeIcon name={file.fileName} mimeType={file.mimeType} size={40} />
      <span className="line-clamp-2 max-w-full break-words text-center text-sm [overflow-wrap:anywhere]">
        {file.fileName}
      </span>
    </button>
  );
}
