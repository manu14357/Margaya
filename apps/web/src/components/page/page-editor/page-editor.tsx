import type { Editor, JSONContent } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import { Paperclip } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AiBlockPanel,
  aiBlockSlashCommand,
  useAiBlock,
} from "@/components/editor/ai/ai-block";
import EditorAiPreview from "@/components/editor/ai/editor-ai-preview";
import { useEditorAi } from "@/components/editor/ai/use-editor-ai";
import BlockHandle from "@/components/editor/block-handle";
import { useCodeBlockToolbar } from "@/components/editor/code-block-toolbar";
import EditorBubbleMenu from "@/components/editor/editor-bubble-menu";
import { useEditorLinkDialog } from "@/components/editor/editor-link-dialog";
import { useEmbedComposer } from "@/components/editor/embed-composer";
import { useImagePreview } from "@/components/editor/image-preview-dialog";
import SlashMenu from "@/components/editor/slash-menu";
import TableHandles from "@/components/editor/table-handles";
import {
  type EditorRange,
  useEditorAssetUpload,
} from "@/components/editor/use-editor-asset-upload";
import { useShiki, useShikiRefresh } from "@/components/editor/use-shiki";
import { useSlashMenu } from "@/components/editor/use-slash-menu";
import type { MentionMember } from "@/components/task/extensions/mention-list";
import { useCreatePage } from "@/hooks/mutations/page/use-create-page";
import { useMarkPageAi } from "@/hooks/mutations/page/use-mark-page-ai";
import { usePageLinkPreview } from "@/hooks/mutations/page/use-page-link-preview";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useMentionMembers } from "@/hooks/use-mention-members";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { parseTaskListMarkdownToNodes } from "@/lib/editor-task-list-paste";
import {
  extractIssueKeyFromUrl,
  extractTaskIdFromUrl,
  normalizeUrl,
} from "@/lib/editor-url-utils";
import { isEmbeddableUrl } from "@/lib/embed-providers";
import { officeListsToHtml } from "@/lib/office-paste";
import { parsePageUrl } from "@/lib/pages/page-paths";
import {
  type ReferenceItem,
  type ReferenceKind,
  referenceNode,
} from "@/lib/pages/page-references";
import { uploadPageAsset } from "@/lib/pages/upload-page-asset";
import { toast } from "@/lib/toast";
import type { PageSummary } from "@/types/page";
import {
  CommentSelectionBubble,
  usePageCommentActions,
} from "../page-comment-actions";
import { useBookmarkComposer } from "./bookmark-composer";
import type { LinkPreviewResult } from "./extensions/bookmark-card";
import {
  promptForLink,
  registerFilePicker,
  registerLinkDialog,
} from "./page-editor-actions";
import {
  createPageEditorExtensions,
  type PageCollaborationBinding,
} from "./page-editor-extensions";
import { pageInsertSlashCommands } from "./page-insert-slash-commands";
import {
  outsideTableCells,
  pageSlashCommands,
  pageSlashGroupLabel,
  withPageGroups,
} from "./page-slash-commands";
import { ReferencePicker, type ReferenceSource } from "./reference-menu";
import { dropSlashQuery } from "./slash-cancel";
import { trackPosition } from "./track-position";
import { useBlockLinks } from "./use-block-links";
import { useSyncedPages } from "./use-synced-pages";
import { useWhiteboardEmbeds } from "./use-whiteboard-embeds";
import "./page-editor.css";
import "tippy.js/dist/tippy.css";

export type PageEditorContent =
  | { type: "markdown"; value: string }
  | { type: "json"; value: JSONContent };

type PageEditorProps = {
  pageId: string;
  workspaceId: string;
  projectId: string;
  editable: boolean;
  /** Live editing over the page socket. */
  collaboration?: PageCollaborationBinding;
  /** Without collaboration: what the editor shows (stored copy, preview). */
  content?: PageEditorContent;
  /** Without collaboration: the markdown after each local edit. */
  onMarkdownChange?: (markdown: string) => void;
  /** The editor instance, for the outline, stats and markdown export. */
  onEditorChange?: (editor: Editor | null) => void;
  className?: string;
};

/**
 * The page body editor: the task description editor's features (slash menu,
 * bubble menu, code blocks, mermaid, uploads, embeds, mentions, task links)
 * plus page links, bound to the page's Yjs document when collaborating.
 */
export default function PageEditor({
  pageId,
  workspaceId,
  projectId,
  editable,
  collaboration,
  content,
  onMarkdownChange,
  onEditorChange,
  className,
}: PageEditorProps) {
  const { t } = useTranslation();
  const { data: activeWorkspace } = useActiveWorkspace();
  const membersRef = useRef<MentionMember[]>([]);
  membersRef.current = useMentionMembers(activeWorkspace?.id ?? "");
  const { data: pages } = useGetPages(projectId);
  const pagesRef = useRef<PageSummary[]>([]);
  pagesRef.current = pages ?? [];

  const editableRef = useRef(editable);
  editableRef.current = editable;
  const onMarkdownChangeRef = useRef(onMarkdownChange);
  onMarkdownChangeRef.current = onMarkdownChange;
  const shellRef = useRef<HTMLElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const openBlockMenuRef = useRef<() => boolean>(() => false);
  const [pageLinkPicker, setPageLinkPicker] = useState<{
    range: EditorRange;
    top: number;
    left: number;
    kinds: ReferenceKind[];
  } | null>(null);
  const canCreatePages = useWorkspacePermission().canCreatePages();
  // Comment threads anchor to the live document only.
  const commentActions = usePageCommentActions(pageId, Boolean(collaboration));
  const canCreatePagesRef = useRef(canCreatePages);
  canCreatePagesRef.current = canCreatePages;
  // "@", "[[" and the slash pickers read members and pages through refs:
  // the editor is built once per document.
  const referenceSourceRef = useRef<ReferenceSource>({
    workspaceId,
    currentPageId: pageId,
    getMembers: () => membersRef.current,
    getProjectPages: () => pagesRef.current,
    canCreatePage: () => canCreatePagesRef.current && editableRef.current,
  });
  referenceSourceRef.current.workspaceId = workspaceId;
  referenceSourceRef.current.currentPageId = pageId;
  const chooseReferenceRef = useRef<
    (editor: Editor, range: EditorRange, item: ReferenceItem) => void
  >(() => {});
  const linkPreview = usePageLinkPreview(pageId);
  const fetchLinkPreviewRef = useRef(linkPreview.mutateAsync);
  fetchLinkPreviewRef.current = linkPreview.mutateAsync;
  const fetchLinkPreview = useCallback(
    (url: string): Promise<LinkPreviewResult> =>
      fetchLinkPreviewRef.current(url),
    [],
  );

  const { highlighter, getHighlighter, toShikiLanguage, supportedLanguages } =
    useShiki();

  const positionAt = useCallback((view: EditorView, pos: number) => {
    const coords = view.coordsAtPos(pos);
    const shellRect = shellRef.current?.getBoundingClientRect();
    if (!shellRect) return { top: coords.bottom + 8, left: coords.left };
    return {
      top: coords.bottom - shellRect.top + 8,
      left: coords.left - shellRect.left,
    };
  }, []);

  const upload = useEditorAssetUpload({
    upload: (file, signal) => uploadPageAsset(pageId, file, signal),
    canUpload: () => editableRef.current,
    scopeId: pageId,
    getEditor: () => editorRef.current,
  });
  const { uploadFiles, openFilePicker } = upload;

  // Handlers read through refs: the editor is built once per document (or
  // per mount without one; parents remount it with a key for new content).
  const offerEmbedRef = useRef<
    ReturnType<typeof useEmbedComposer>["offerEmbed"] | null
  >(null);

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: editableRef.current,
      extensions: createPageEditorExtensions({
        placeholder: t("pages:editor.placeholder"),
        emptyLinePlaceholder: t("pages:detail.emptyLinePlaceholder"),
        workspaceId,
        projectId,
        getMembers: () => membersRef.current,
        getHighlighter,
        toShikiLanguage,
        collaboration,
        onOpenBlockMenu: () => openBlockMenuRef.current(),
        pageId,
        fetchLinkPreview,
        references: {
          getSource: () => referenceSourceRef.current,
          choose: (active, range, item) =>
            chooseReferenceRef.current(active, range, item),
        },
      }),
      // Never set content on a collaborative editor: the Yjs document is the
      // only source, and initial content would duplicate across clients.
      ...(collaboration || !content
        ? {}
        : content.type === "markdown"
          ? { content: content.value, contentType: "markdown" as const }
          : { content: content.value }),
      editorProps: {
        attributes: {
          class: "margaya-tiptap-prose",
          "aria-label": t("pages:editor.ariaLabel"),
        },
        transformPastedHTML: officeListsToHtml,
        handlePaste: (view, event) => {
          if (!editableRef.current) return false;
          const files = Array.from(event.clipboardData?.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            void uploadFiles(files, editorRef.current);
            return true;
          }
          const plainText = event.clipboardData?.getData("text/plain") || "";
          const taskListNodes = parseTaskListMarkdownToNodes(plainText);
          if (taskListNodes) {
            event.preventDefault();
            const nodes = taskListNodes.map((node) =>
              view.state.schema.nodeFromJSON(node),
            );
            view.dispatch(
              view.state.tr
                .replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0))
                .scrollIntoView(),
            );
            return true;
          }
          const pasted = plainText.trim();
          if (!pasted || /\s/.test(pasted)) return false;
          const url = normalizeUrl(pasted);
          if (!url) return false;

          const pageLink = parsePageUrl(url);
          if (pageLink) {
            event.preventDefault();
            const linked = pagesRef.current.find(
              (page) => page.id === pageLink.pageId,
            );
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                view.state.schema.nodes.margayaPageLink.create({
                  pageId: pageLink.pageId,
                  title: linked?.title ?? "",
                }),
              ),
            );
            return true;
          }

          const issueKey = extractIssueKeyFromUrl(url);
          const taskIdFromUrl = extractTaskIdFromUrl(url);
          if (issueKey || taskIdFromUrl) {
            event.preventDefault();
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                view.state.schema.nodes.margayaIssueLink.create({
                  url,
                  issueKey: issueKey || "",
                  taskId: taskIdFromUrl || "",
                }),
              ),
            );
            return true;
          }

          if (!isEmbeddableUrl(url)) return false;
          event.preventDefault();
          const { from } = view.state.selection;
          const linkMark = view.state.schema.marks.link?.create({ href: url });
          view.dispatch(
            view.state.tr
              .replaceSelectionWith(
                view.state.schema.text(url, linkMark ? [linkMark] : []),
                false,
              )
              .scrollIntoView(),
          );
          offerEmbedRef.current?.({
            url,
            ...positionAt(view, view.state.selection.from),
            linkRange: { from, to: from + url.length },
          });
          return true;
        },
        handleDrop: (view, event) => {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length === 0 || !editableRef.current) return false;
          event.preventDefault();
          const coordinates = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });
          void uploadFiles(
            files,
            editorRef.current,
            coordinates
              ? { from: coordinates.pos, to: coordinates.pos }
              : undefined,
          );
          return true;
        },
        handleTextInput: (view, _from, _to, text) => {
          // "```" at the start of a paragraph opens a code block.
          if (text !== "`") return false;
          const { state } = view;
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return false;
          const before = $from.parent.textBetween(
            0,
            $from.parentOffset,
            "\0",
            "\0",
          );
          if (!/^\s*``$/.test(before)) return false;
          const start = $from.before();
          const codeBlock = state.schema.nodes.codeBlock?.create();
          if (!codeBlock) return false;
          const tr = state.tr.replaceWith(
            start,
            start + $from.parent.nodeSize,
            codeBlock,
          );
          tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)));
          view.dispatch(tr.scrollIntoView());
          return true;
        },
        handleKeyDown: (view, event) => {
          // Ctrl/Cmd+A inside a code block selects just that block.
          if (
            !(event.metaKey || event.ctrlKey) ||
            event.key.toLowerCase() !== "a"
          ) {
            return false;
          }
          const { $from } = view.state.selection;
          if ($from.parent.type.name !== "codeBlock") return false;
          event.preventDefault();
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, $from.start(), $from.end()),
            ),
          );
          return true;
        },
      },
      onUpdate: ({ editor: active, transaction }) => {
        if (collaboration || !editableRef.current) return;
        if (!transaction.docChanged) return;
        onMarkdownChangeRef.current?.(active.getMarkdown());
      },
    },
    [collaboration?.doc, collaboration?.provider],
  );
  editorRef.current = editor;

  const { available: aiAvailable } = useAiAvailability(projectId || null);
  const aiTarget = useMemo(
    () => ({ kind: "page" as const, id: pageId }),
    [pageId],
  );
  // Accepted AI text labels the page AI-generated (EU AI Act Article 50).
  const markPageAi = useMarkPageAi(pageId);
  const labelAiText = () => markPageAi.mutate("editor_assist");
  const ai = useEditorAi({
    editor,
    workspaceId,
    target: aiTarget,
    onApplied: labelAiText,
  });
  const aiEnabled = aiAvailable && editable;
  const aiBlock = useAiBlock({
    editor,
    workspaceId,
    pageId,
    onApplied: labelAiText,
  });
  const openAiBlock = aiBlock.open;
  const startAi = ai.start;

  const embed = useEmbedComposer({
    editor,
    canEdit: () => editableRef.current,
  });
  offerEmbedRef.current = embed.offerEmbed;

  const bookmark = useBookmarkComposer({
    editor,
    canEdit: () => editableRef.current,
    fetchPreview: fetchLinkPreview,
  });
  const { copyBlockLink } = useBlockLinks({
    editor,
    workspaceId,
    projectId,
    pageId,
  });

  const createPage = useCreatePage();
  const createPageRef = useRef(createPage.mutateAsync);
  createPageRef.current = createPage.mutateAsync;

  // A new page is a sub-page of this one; its link goes where the picker
  // (or the slash) was once the page exists.
  const createLinkedPage = useCallback(
    async (active: Editor, range: EditorRange, title: string) => {
      active.chain().focus().deleteRange(range).run();
      const tracker = trackPosition(active, range.from);
      try {
        const page = await createPageRef.current({
          projectId,
          parentId: pageId,
          ...(title ? { title } : {}),
        });
        if (active.isDestroyed || !editableRef.current) return;
        active
          .chain()
          .focus()
          .insertContentAt(tracker.get(), [
            {
              type: "margayaPageLink",
              attrs: { pageId: page.id, title: page.title },
            },
            { type: "text", text: " " },
          ])
          .run();
      } catch {
        toast.error(t("pages:editor.references.createFailed"));
      } finally {
        tracker.stop();
      }
    },
    [pageId, projectId, t],
  );

  chooseReferenceRef.current = (active, range, item) => {
    if (!editableRef.current) return;
    if (item.kind === "create") {
      void createLinkedPage(active, range, item.title);
      return;
    }
    active
      .chain()
      .focus()
      .insertContentAt(range, [
        referenceNode(item),
        { type: "text", text: " " },
      ])
      .run();
  };

  useShikiRefresh(editor, highlighter);

  useEffect(() => {
    onEditorChange?.(editor);
    return () => onEditorChange?.(null);
  }, [editor, onEditorChange]);

  // No update event: toggling editability is not an edit.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(editable, false);
    editor.view.dom.setAttribute("aria-readonly", String(!editable));
  }, [editor, editable]);

  const imagePreview = useImagePreview(
    editor,
    t("tasks:detail.editor.previewImage"),
  );

  const bookmarkOpen = bookmark.open;
  const embedOpenInput = embed.openInput;
  const whiteboards = useWhiteboardEmbeds({
    editor,
    workspaceId,
    projectId,
    canEdit: () => editableRef.current,
  });
  const whiteboardCommands = whiteboards.commands;
  const syncedPages = useSyncedPages({
    editor,
    projectId,
    pageId,
    canEdit: () => editableRef.current,
  });
  const syncedPageCommands = syncedPages.commands;
  // withPageGroups: commands shared with the task editor use its groups.
  // outsideTableCells: page-wide blocks (databases, boards...) hide in a cell.
  const commands = useMemo(
    () =>
      outsideTableCells(
        withPageGroups([
          ...pageSlashCommands(t, {
            onFile: (active) => openFilePicker(active),
            onPageLink: (active, range) =>
              setPageLinkPicker({
                range,
                kinds: ["page"],
                ...positionAt(active.view, range.to),
              }),
            // The AI group only shows when AI is on for this page's project.
            ...(aiEnabled ? { onAi: startAi } : {}),
          }),
          ...pageInsertSlashCommands(t, {
            onNewSubpage: (active, range) =>
              void createLinkedPage(active, range, ""),
            onTaskLink: (active, range) =>
              setPageLinkPicker({
                range,
                kinds: ["task"],
                ...positionAt(active.view, range.to),
              }),
            onImage: (active) => openFilePicker(active),
            onBookmark: (active) =>
              bookmarkOpen(
                positionAt(active.view, active.state.selection.from),
              ),
            onEmbed: (active) =>
              embedOpenInput(
                positionAt(active.view, active.state.selection.from),
              ),
            onCopyBlockLink: (_active, pos) => void copyBlockLink(pos),
          }),
          ...whiteboardCommands,
          ...syncedPageCommands,
          ...(aiEnabled ? [aiBlockSlashCommand(t, openAiBlock)] : []),
        ]),
      ),
    [
      openFilePicker,
      whiteboardCommands,
      syncedPageCommands,
      positionAt,
      t,
      aiEnabled,
      openAiBlock,
      startAi,
      createLinkedPage,
      bookmarkOpen,
      embedOpenInput,
      copyBlockLink,
    ],
  );
  const slash = useSlashMenu({
    editor,
    commands,
    canEdit: () => editableRef.current,
    positionAt: (active, pos) => positionAt(active.view, pos),
  });

  const codeBlocks = useCodeBlockToolbar({
    editor,
    shellRef,
    canEdit: editable,
    supportedLanguages,
    toShikiLanguage,
  });

  const { openLinkDialog, linkDialog } = useEditorLinkDialog();
  const setLink = useCallback(() => {
    if (!editableRef.current || !editor) return;
    promptForLink(editor);
  }, [editor]);

  // The formatting toolbar above the canvas opens this editor's link dialog.
  useEffect(() => {
    if (!editor) return;
    return registerLinkDialog(editor, () => {
      if (editableRef.current) openLinkDialog(editor);
    });
  }, [editor, openLinkDialog]);

  // The formatting toolbar above the canvas inserts images through this
  // editor's file input.
  useEffect(() => {
    if (!editor) return;
    return registerFilePicker(editor, () => {
      if (editableRef.current) openFilePicker(editor);
    });
  }, [editor, openFilePicker]);

  // Closing the picker without a choice removes the "/query" that opened
  // it, and Escape puts the cursor back there.
  const closePageLinkPicker = () => {
    const picker = pageLinkPicker;
    setPageLinkPicker(null);
    if (!picker) return;
    const refocus = Boolean(
      document.activeElement?.closest(".margaya-tiptap-slash-menu"),
    );
    dropSlashQuery(editor, picker.range, refocus);
  };

  const insertPickedReference = (item: ReferenceItem) => {
    const picker = pageLinkPicker;
    setPageLinkPicker(null);
    if (!editor || !picker) return;
    chooseReferenceRef.current(editor, picker.range, item);
  };

  return (
    <section
      ref={shellRef}
      className={cn(
        "margaya-tiptap-shell margaya-page-editor group",
        upload.isDragActive && "is-drag-active",
        className,
      )}
      {...upload.shellDragHandlers}
    >
      <input
        ref={upload.fileInputRef}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={upload.onFileInputChange}
      />
      {codeBlocks.toolbar}
      <BlockHandle
        editor={editor}
        shellRef={shellRef}
        editable={editable}
        openMenuRef={openBlockMenuRef}
        onAi={aiEnabled ? ai.begin : undefined}
        onCopyLink={(pos) => void copyBlockLink(pos)}
        onComment={
          editor && commentActions.canComment
            ? (pos) => commentActions.onBlock(editor, pos)
            : undefined
        }
      />
      {editor && editable && (
        <>
          <EditorBubbleMenu
            editor={editor}
            onSetLink={setLink}
            variant="page"
            ai={aiEnabled ? ai : undefined}
            onComment={
              commentActions.canComment
                ? () => commentActions.onSelection(editor)
                : undefined
            }
          />
          <TableHandles editor={editor} />
        </>
      )}
      {editor && !editable && commentActions.canComment && (
        <CommentSelectionBubble
          editor={editor}
          onComment={() => commentActions.onSelection(editor)}
        />
      )}
      {editor && editable && slash.menu && (
        <SlashMenu
          menu={slash.menu}
          filtered={slash.filtered}
          onRun={slash.run}
          onSelect={slash.select}
          groupLabel={(group) => pageSlashGroupLabel(t, group)}
          parent={slash.parent}
          onBack={slash.back}
        />
      )}
      {editor && editable && pageLinkPicker && (
        <ReferencePicker
          source={referenceSourceRef.current}
          kinds={pageLinkPicker.kinds}
          top={pageLinkPicker.top}
          left={pageLinkPicker.left}
          onSelect={insertPickedReference}
          onClose={closePageLinkPicker}
        />
      )}
      {editor && aiEnabled && (
        <AiBlockPanel editor={editor} block={aiBlock} shellRef={shellRef} />
      )}
      {editor && aiEnabled && (
        <EditorAiPreview editor={editor} ai={ai} shellRef={shellRef} />
      )}
      {editable && embed.element}
      {editable && whiteboards.element}
      {editable && syncedPages.element}
      {editable && bookmark.element}
      <EditorContent
        editor={editor}
        className="margaya-tiptap-content"
        data-tip={editable ? "page.editor" : undefined}
        onMouseMove={codeBlocks.onMouseMove}
        onMouseLeave={codeBlocks.onMouseLeave}
      />
      {editable && (
        <button
          type="button"
          className="margaya-editor-quick-attach"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => openFilePicker(editor)}
          aria-label={t("tasks:detail.editor.attachFile")}
          title={t("tasks:detail.editor.attachFile")}
        >
          <Paperclip className="size-3.5" />
        </button>
      )}
      {editable && upload.isDragActive && (
        <div className="margaya-editor-drop-indicator">
          <span>{t("tasks:detail.editor.dropToUpload")}</span>
        </div>
      )}
      {imagePreview.dialog}
      {linkDialog}
    </section>
  );
}
