import {
  SYNCED_PAGE_MAX_DEPTH,
  SyncedPage as SyncedPageNode,
  syncedPageId,
} from "@margaya/editor-schema";
import { useNavigate } from "@tanstack/react-router";
import type { AnyExtension } from "@tiptap/core";
import type { NodeViewProps } from "@tiptap/react";
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
} from "@tiptap/react";
import { ExternalLink, Repeat2 } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type * as Y from "yjs";
import {
  type SyncedPageDoc,
  useSyncedPageDoc,
} from "@/components/page/collab/use-synced-page-doc";
import PageLogo from "@/components/page/page-logo";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetPage } from "@/hooks/queries/page/use-get-page";
import { cn } from "@/lib/cn";
import { pagePath } from "@/lib/pages/page-paths";
import "./page-content-blocks.css";

// A synced block: another page's content, live, inside this page. It reads
// the source over the source's own page socket with the viewer's rights, so
// every keystroke there shows here, and a page the viewer can't open is a
// placeholder that names nothing. Where the viewer may edit the source (and
// this page is being edited), the content is edited in place; the edits
// belong to the source page. A page never shows itself, and blocks nest at
// most SYNCED_PAGE_MAX_DEPTH pages deep, so cycles end in a notice.

/** What the nested editor needs to read (and maybe edit) the source. */
export type SyncedPageSource = {
  pageId: string;
  projectId: string;
  doc: Y.Doc;
  provider: unknown;
  /** The pages already on screen above this block, outermost first. */
  ancestors: string[];
};

export type SyncedPageOptions = {
  workspaceId: string;
  /** The page holding the block. */
  hostPageId: string;
  /** Pages showing this page through synced blocks, outermost first. */
  ancestors: string[];
  /** The page editor's extensions bound to the source document. */
  buildExtensions: ((source: SyncedPageSource) => AnyExtension[]) | null;
};

/** Why a block shows a notice instead of the source, or null to show it. */
export function syncedPageBlocker(
  sourceId: string,
  hostPageId: string,
  ancestors: readonly string[],
): "cycle" | "depth" | null {
  const chain = [...ancestors, hostPageId].filter(Boolean);
  if (chain.includes(sourceId)) return "cycle";
  if (chain.length >= SYNCED_PAGE_MAX_DEPTH) return "depth";
  return null;
}

function Frame({
  selected,
  children,
  dashed,
}: {
  selected: boolean;
  children: React.ReactNode;
  dashed?: boolean;
}) {
  return (
    <div
      className={cn(
        "my-3 rounded-lg border border-border",
        dashed ? "border-dashed" : "bg-card/40",
        selected && "ring-2 ring-ring",
      )}
      data-testid="page-synced-block"
    >
      {children}
    </div>
  );
}

function Notice({
  title,
  hint,
  selected,
  action,
}: {
  title: string;
  hint: string;
  selected: boolean;
  action?: React.ReactNode;
}) {
  return (
    <Frame selected={selected} dashed>
      <div className="flex items-center gap-3 px-3 py-3 text-muted-foreground text-sm">
        <Repeat2 aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-foreground">{title}</span>
          {hint}
        </span>
        {action}
      </div>
    </Frame>
  );
}

function OpenLink({
  href,
  onOpen,
  label,
}: {
  href: string;
  onOpen: () => void;
  label: string;
}) {
  return (
    <a
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onOpen();
      }}
      className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 text-muted-foreground text-xs outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 motion-reduce:transition-none"
    >
      <ExternalLink aria-hidden="true" className="size-3.5" />
      {label}
    </a>
  );
}

function SyncedContent({
  source,
  live,
  editable,
  buildExtensions,
  label,
}: {
  source: SyncedPageSource;
  live: SyncedPageDoc;
  editable: boolean;
  buildExtensions: (source: SyncedPageSource) => AnyExtension[];
  label: string;
}) {
  // One editor per source document; editability follows the socket.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the document identifies the source
  const extensions = useMemo(() => buildExtensions(source), [source.doc]);
  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: false,
      extensions,
      editorProps: {
        attributes: {
          class: "margaya-tiptap-prose margaya-synced-page-prose",
          "aria-label": label,
        },
      },
    },
    [source.doc],
  );
  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) {
      editor.setEditable(editable, false);
    }
  }, [editor, editable]);
  if (!live.hasSynced || !editor) {
    return (
      <div className="space-y-2 px-4 py-3">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  return (
    <EditorContent
      editor={editor}
      className="margaya-synced-page-content px-4 py-1"
    />
  );
}

function SyncedPageView({ node, extension, selected, editor }: NodeViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const options = extension.options as SyncedPageOptions;
  const sourceId = syncedPageId(node.attrs.pageId);
  const blocker = sourceId
    ? syncedPageBlocker(sourceId, options.hostPageId, options.ancestors)
    : null;
  const page = useGetPage(sourceId, {
    enabled: Boolean(sourceId) && blocker !== "cycle",
  });
  const data = page.data;
  const readable = Boolean(data && !data.archivedAt && data.projectId);
  const live = useSyncedPageDoc(sourceId, {
    enabled: readable && blocker === null && Boolean(options.buildExtensions),
  });
  const hostEditable = useEditorState({
    editor,
    selector: ({ editor: host }) => host?.isEditable ?? false,
  });

  if (!sourceId) return <NodeViewWrapper />;

  if (blocker === "cycle") {
    return (
      <NodeViewWrapper>
        <Notice
          selected={selected}
          title={t("pages:editor.syncedPage.cycle")}
          hint={t("pages:editor.syncedPage.cycleHint")}
        />
      </NodeViewWrapper>
    );
  }
  if (page.isLoading) {
    return (
      <NodeViewWrapper>
        <Frame selected={selected}>
          <Skeleton className="m-3 h-4 w-40" />
          <Skeleton className="mx-3 mb-3 h-12" />
        </Frame>
      </NodeViewWrapper>
    );
  }
  if (!data || !readable || !data.projectId || live.closed) {
    return (
      <NodeViewWrapper>
        <Notice
          selected={selected}
          title={t("pages:editor.syncedPage.unavailable")}
          hint={t("pages:editor.syncedPage.unavailableHint")}
        />
      </NodeViewWrapper>
    );
  }

  const projectId = data.projectId;
  const title = data.title.trim() || t("pages:list.untitled");
  const href = pagePath(options.workspaceId, projectId, data.id);
  const open = () =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
      params: {
        workspaceId: options.workspaceId,
        projectId,
        pageId: data.id,
      },
    });
  const openLink = (
    <OpenLink
      href={href}
      onOpen={open}
      label={t("pages:editor.syncedPage.openOriginal")}
    />
  );

  if (blocker === "depth") {
    return (
      <NodeViewWrapper>
        <Notice
          selected={selected}
          title={title}
          hint={t("pages:editor.syncedPage.tooDeep")}
          action={openLink}
        />
      </NodeViewWrapper>
    );
  }

  const canEditHere =
    hostEditable && live.canWrite && Boolean(data.capabilities?.canEdit);

  return (
    <NodeViewWrapper>
      <Frame selected={selected}>
        <div
          className="flex items-center gap-2 border-border/60 border-b px-3 py-1.5"
          contentEditable={false}
        >
          <Repeat2
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <PageLogo
            logoKind={data.logoKind}
            logoValue={data.logoValue}
            className="size-3.5"
          />
          <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">
            {t("pages:editor.syncedPage.from", { title })}
          </span>
          {openLink}
        </div>
        {live.doc && options.buildExtensions ? (
          <SyncedContent
            source={{
              pageId: data.id,
              projectId,
              doc: live.doc,
              provider: live.provider,
              ancestors: [...options.ancestors, options.hostPageId].filter(
                Boolean,
              ),
            }}
            live={live}
            editable={canEditHere}
            buildExtensions={options.buildExtensions}
            label={t("pages:editor.syncedPage.contentLabel", { title })}
          />
        ) : null}
      </Frame>
    </NodeViewWrapper>
  );
}

/** The page editor's synced block, reading its source live. */
export const SyncedPageBlock = SyncedPageNode.extend<SyncedPageOptions>({
  addOptions() {
    return {
      workspaceId: "",
      hostPageId: "",
      ancestors: [],
      buildExtensions: null,
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(SyncedPageView, {
      // The nested editor and the card's links handle their own events; the
      // host editor only selects the block from its frame.
      stopEvent: ({ event }) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return false;
        if (target.closest(".margaya-synced-page-content")) return true;
        return event.type === "click" && Boolean(target.closest("a, button"));
      },
    });
  },
});
