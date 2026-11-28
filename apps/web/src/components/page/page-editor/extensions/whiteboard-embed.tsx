import {
  WhiteboardEmbed as WhiteboardEmbedNode,
  whiteboardEmbedAttributes,
} from "@margaya/editor-schema";
import { useNavigate } from "@tanstack/react-router";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { ExternalLink, Frame, PenTool } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { useWhiteboardEmbed } from "@/hooks/queries/whiteboard/use-whiteboard-embed";
import { cn } from "@/lib/cn";
import {
  publicWhiteboardPath,
  publicWhiteboardPreviewUrl,
  whiteboardEmbedPreviewUrl,
  whiteboardPath,
} from "@/lib/whiteboards/whiteboard-paths";
import "./page-content-blocks.css";

// A whiteboard (or one frame of it) inside a page: a live preview card that
// opens the board. Signed-in viewers see it through the API with their own
// rights, so a board they can't open shows as unavailable, never its title.
// Public pages get only published boards, by their public link.

export type WhiteboardEmbedOptions = {
  workspaceId: string;
};

type CardProps = {
  title: string;
  frameTitle: string;
  icon: string | null;
  href: string | null;
  onOpen: (() => void) | null;
  preview: React.ReactNode;
  selected: boolean;
};

function EmbedCard({
  title,
  frameTitle,
  icon,
  href,
  onOpen,
  preview,
  selected,
}: CardProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "margaya-whiteboard-embed my-3 overflow-hidden rounded-lg border border-border bg-card",
        selected && "ring-2 ring-ring",
      )}
      data-testid="page-whiteboard-embed"
    >
      <div className="flex items-center gap-2 border-border/60 border-b px-3 py-2">
        {icon ? (
          <span aria-hidden="true" className="text-base leading-none">
            {icon}
          </span>
        ) : frameTitle ? (
          <Frame
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : (
          <PenTool
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        )}
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {title}
          {frameTitle && (
            <span className="text-muted-foreground"> · {frameTitle}</span>
          )}
        </span>
        {href && onOpen && (
          <a
            href={href}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onOpen();
            }}
            className="inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-muted-foreground text-xs outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 motion-reduce:transition-none"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            {t("pages:editor.whiteboardEmbed.open")}
          </a>
        )}
      </div>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t("pages:editor.whiteboardEmbed.openNamed", { title })}
          className="block w-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {preview}
        </button>
      ) : (
        preview
      )}
    </div>
  );
}

function PreviewImage({ src, alt }: { src: string; alt: string }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) {
    return (
      <p className="flex aspect-[16/7] items-center justify-center bg-muted/40 text-muted-foreground text-sm">
        {t("pages:editor.whiteboardEmbed.previewFailed")}
      </p>
    );
  }
  return (
    <div className="flex aspect-[16/7] items-center justify-center overflow-hidden bg-muted/30">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        // Drawn in the light theme; dark mode flips its lightness like the
        // board list's thumbnails do, keeping the hues.
        className="size-full object-contain p-3 dark:hue-rotate-180 dark:invert-[0.91]"
        onError={() => setFailed(src)}
      />
    </div>
  );
}

function Unavailable({ selected }: { selected: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "my-3 flex items-center gap-3 rounded-lg border border-border border-dashed px-3 py-3 text-muted-foreground text-sm",
        selected && "ring-2 ring-ring",
      )}
      data-testid="page-whiteboard-embed-unavailable"
    >
      <PenTool aria-hidden="true" className="size-4 shrink-0" />
      <span>
        <span className="block font-medium text-foreground">
          {t("pages:editor.whiteboardEmbed.unavailable")}
        </span>
        {t("pages:editor.whiteboardEmbed.unavailableHint")}
      </span>
    </div>
  );
}

function WhiteboardEmbedView({ node, extension, selected }: NodeViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { workspaceId } = extension.options as WhiteboardEmbedOptions;
  const embed = whiteboardEmbedAttributes(node.attrs);
  const board = useWhiteboardEmbed(embed.whiteboardId);

  if (!embed.whiteboardId) return <NodeViewWrapper />;

  if (board.isLoading) {
    return (
      <NodeViewWrapper data-drag-handle="">
        <div className="my-3 overflow-hidden rounded-lg border border-border">
          <Skeleton className="m-3 h-4 w-40" />
          <Skeleton className="aspect-[16/7] w-full rounded-none" />
        </div>
      </NodeViewWrapper>
    );
  }
  const data = board.data;
  if (!data || data.archivedAt) {
    return (
      <NodeViewWrapper data-drag-handle="">
        <Unavailable selected={selected} />
      </NodeViewWrapper>
    );
  }

  const title = data.title.trim() || t("whiteboards:list.untitled");
  const frameTitle = embed.frameId
    ? embed.title || t("pages:editor.whiteboardEmbed.untitledFrame")
    : "";
  const path = whiteboardPath(workspaceId, data.projectId, data.id);
  const href = embed.frameId
    ? `${path}?element=${encodeURIComponent(embed.frameId)}`
    : path;
  const open = () =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/whiteboards/$whiteboardId",
      params: { workspaceId, projectId: data.projectId, whiteboardId: data.id },
      search: embed.frameId ? { element: embed.frameId } : {},
    });

  return (
    <NodeViewWrapper data-drag-handle="">
      <EmbedCard
        title={title}
        frameTitle={frameTitle}
        icon={data.icon}
        href={href}
        onOpen={open}
        selected={selected}
        preview={
          data.elementCount > 0 ? (
            <PreviewImage
              src={whiteboardEmbedPreviewUrl(
                data.id,
                data.contentVersion,
                embed.frameId,
              )}
              alt={t("pages:editor.whiteboardEmbed.previewAlt", {
                title: frameTitle || title,
              })}
            />
          ) : (
            <p className="flex aspect-[16/7] items-center justify-center bg-muted/30 text-muted-foreground text-sm">
              {t("pages:editor.whiteboardEmbed.empty")}
            </p>
          )
        }
      />
    </NodeViewWrapper>
  );
}

/** The page editor's block: the shared node with its live preview. */
export const WhiteboardEmbedBlock =
  WhiteboardEmbedNode.extend<WhiteboardEmbedOptions>({
    addOptions() {
      return { workspaceId: "" };
    },

    addNodeView() {
      return ReactNodeViewRenderer(WhiteboardEmbedView, {
        // The card's own buttons navigate; the editor only selects the block.
        stopEvent: ({ event }) =>
          event.type === "click" &&
          event.target instanceof HTMLElement &&
          Boolean(event.target.closest("a, button")),
      });
    },
  });

function PublicWhiteboardEmbedView({ node }: NodeViewProps) {
  const { t } = useTranslation();
  const token =
    typeof node.attrs.publicToken === "string" ? node.attrs.publicToken : "";
  const frameId = whiteboardEmbedAttributes({
    whiteboardId: "public",
    frameId: node.attrs.frameId,
  }).frameId;
  if (!token) return <NodeViewWrapper />;
  const title =
    String(node.attrs.title ?? "").trim() || t("whiteboards:list.untitled");
  const href = publicWhiteboardPath(token);
  return (
    <NodeViewWrapper>
      <EmbedCard
        title={title}
        frameTitle=""
        icon={null}
        href={href}
        onOpen={() => window.location.assign(href)}
        selected={false}
        preview={
          <PreviewImage
            src={publicWhiteboardPreviewUrl(token, frameId)}
            alt={t("pages:editor.whiteboardEmbed.previewAlt", { title })}
          />
        }
      />
    </NodeViewWrapper>
  );
}

/**
 * The public page's read-only block: the API keeps an embed only for a
 * published board and hands over its public token instead of its id.
 */
export const PublicWhiteboardEmbedBlock = WhiteboardEmbedNode.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      publicToken: { default: "", rendered: false },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(PublicWhiteboardEmbedView);
  },
});
