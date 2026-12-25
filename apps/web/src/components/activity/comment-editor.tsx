import type { Editor } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import { Table } from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import { Fragment, Slice } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  Check,
  ChevronDown,
  Columns3,
  Copy,
  Grid2x2X,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Paperclip,
  Rows3,
  UnderlineIcon,
} from "lucide-react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Highlighter } from "shiki";
import { calloutSlashCommand } from "@/components/editor/callout-slash-command";
import { useEditorLinkDialog } from "@/components/editor/editor-link-dialog";
import { Callout } from "@/components/editor/extensions/callout";
import { EditorImage } from "@/components/editor/extensions/editor-image";
import { useImagePreview } from "@/components/editor/image-preview-dialog";
import { AttachmentCard } from "@/components/task/extensions/attachment-card";
import { EmbedBlock } from "@/components/task/extensions/embed-block";
import { MargayaIssueLink } from "@/components/task/extensions/margaya-issue-link";
import { MargayaMention } from "@/components/task/extensions/margaya-mention";
import type { MentionMember } from "@/components/task/extensions/mention-list";
import { MentionSuggestion } from "@/components/task/extensions/mention-suggestion";
import { MermaidBlock } from "@/components/task/extensions/mermaid-block";
import {
  SHIKI_CODEBLOCK_REFRESH_META,
  ShikiCodeBlock,
} from "@/components/task/extensions/shiki-code-block";
import { TaskItemWithCheckbox } from "@/components/task/extensions/task-item-with-checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useMentionMembers } from "@/hooks/use-mention-members";
import { cn } from "@/lib/cn";
import { parseTaskListMarkdownToNodes } from "@/lib/editor-task-list-paste";
import {
  extractIssueKeyFromUrl,
  extractTaskIdFromUrl,
  isYouTubeUrl,
  normalizeUrl,
} from "@/lib/editor-url-utils";
import { isInCodeBlockLanguagePicker } from "@/lib/is-in-codeblock-language-picker";
import { normalizeCommentMarkdown } from "@/lib/normalize-comment-markdown";
import { officeListsToHtml } from "@/lib/office-paste";
import { toast } from "@/lib/toast";
import { uploadFilesWithProgress } from "@/lib/upload-files";
import { uploadTaskImage } from "@/lib/upload-task-image";

type CommentEditorProps = {
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  className?: string;
  contentClassName?: string;
  proseClassName?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  showBubbleMenu?: boolean;
  slashMenuPosition?: "absolute" | "fixed";
  onSubmitShortcut?: () => void;
  onCancelShortcut?: () => void;
  taskId?: string;
  uploadSurface?: "description" | "comment";
  ensureTaskId?: () => Promise<string | null>;
  showQuickAttachButton?: boolean;
  onAttachActionChange?: (attach: (() => void) | null) => void;
  /**
   * False hides the File command and the attach button, and consumes pasted
   * or dropped files without inserting anything.
   */
  allowFileUploads?: boolean;
  /** Toast shown when a file is pasted or dropped with uploads off. */
  fileUploadsDisabledMessage?: string;
  /**
   * With no task to hold files yet (a new request), picked, pasted and
   * dropped files go here to wait for the save instead of uploading.
   */
  onQueueFiles?: (files: File[]) => void;
  /** Hands out the editor's upload, for drop zones around it. */
  onUploadFilesChange?: (upload: ((files: File[]) => void) | null) => void;
  /** Called once the editor exists and holds `value`, before any edit. */
  onEditorReady?: (editor: Editor) => void;
};

type SlashRange = { from: number; to: number };

type SlashCommand = {
  id: string;
  label: string;
  group: "text" | "lists" | "insert";
  shortcut?: string;
  search: string;
  run: (editor: Editor, range: SlashRange) => void;
};

type SlashMenuState = {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
  selectedIndex: number;
};

type HoveredCodeBlock = {
  language: string;
  nodePos: number;
  top: number;
  left: number;
};

const CODE_LANG_VALUES = [
  "bash",
  "csharp",
  "cpp",
  "css",
  "go",
  "graphql",
  "html",
  "json",
  "java",
  "javascript",
  "markdown",
  "mermaid",
  "plaintext",
  "python",
  "rust",
  "sql",
  "swift",
  "typescript",
  "yaml",
] as const;

type EmbedComposerErrorKey = "embedErrorInvalidUrl" | "embedErrorYoutubeOnly";

const COMMENT_SHIKI_LANGUAGE_ALIASES: Record<string, string> = {
  plaintext: "text",
};

type EmbedComposerState = {
  mode: "choice" | "input";
  url: string;
  top: number;
  left: number;
  linkRange?: { from: number; to: number };
  range?: SlashRange;
};

export default function CommentEditor({
  value,
  onChange,
  placeholder,
  className,
  contentClassName,
  proseClassName,
  autoFocus = false,
  disabled = false,
  readOnly = false,
  showBubbleMenu = true,
  slashMenuPosition = "absolute",
  onSubmitShortcut,
  onCancelShortcut,
  taskId,
  uploadSurface = "comment",
  ensureTaskId,
  showQuickAttachButton = true,
  onAttachActionChange,
  allowFileUploads = true,
  fileUploadsDisabledMessage,
  onQueueFiles,
  onUploadFilesChange,
  onEditorReady,
}: CommentEditorProps) {
  const { t } = useTranslation();
  const resolvedPlaceholder =
    placeholder ?? t("activity:comment.leavePlaceholder");
  const { data: activeWorkspace } = useActiveWorkspace();
  const mentionMembersRef = useRef<MentionMember[]>([]);
  mentionMembersRef.current = useMentionMembers(activeWorkspace?.id ?? "");
  const editorShellRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const isSyncingRef = useRef(false);
  const hasHydratedRef = useRef(false);
  const latestValueRef = useRef(normalizeCommentMarkdown(value || ""));
  const lastEditorRef = useRef<Editor | null>(null);
  const taskIdRef = useRef(taskId);
  const ensureTaskIdRef = useRef(ensureTaskId);
  const uploadSurfaceRef = useRef(uploadSurface);
  // Refs, not deps: the editor instance must not be rebuilt when these change.
  const allowFileUploadsRef = useRef(allowFileUploads);
  allowFileUploadsRef.current = allowFileUploads;
  const fileUploadsDisabledMessageRef = useRef(fileUploadsDisabledMessage);
  fileUploadsDisabledMessageRef.current = fileUploadsDisabledMessage;
  const onQueueFilesRef = useRef(onQueueFiles);
  onQueueFilesRef.current = onQueueFiles;
  const onSubmitShortcutRef = useRef(onSubmitShortcut);
  const onCancelShortcutRef = useRef(onCancelShortcut);
  onSubmitShortcutRef.current = onSubmitShortcut;
  onCancelShortcutRef.current = onCancelShortcut;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const onEditorReadyRef = useRef(onEditorReady);
  onEditorReadyRef.current = onEditorReady;
  const pendingImageInsertRef = useRef<{
    editor: Editor;
    range?: SlashRange;
  } | null>(null);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [shikiHighlighter, setShikiHighlighter] = useState<Highlighter | null>(
    null,
  );
  const shikiHighlighterRef = useRef<Highlighter | null>(null);
  const [hoveredCodeBlock, setHoveredCodeBlock] =
    useState<HoveredCodeBlock | null>(null);
  const hoveredCodeBlockElementRef = useRef<HTMLElement | null>(null);
  const codeLanguageHideTimeoutRef = useRef<number | null>(null);
  const codeCopyResetTimeoutRef = useRef<number | null>(null);
  const [isCodeLanguageMenuOpen, setIsCodeLanguageMenuOpen] = useState(false);
  const [isCodeCopied, setIsCodeCopied] = useState(false);
  const [embedComposer, setEmbedComposer] = useState<EmbedComposerState | null>(
    null,
  );
  const [embedComposerError, setEmbedComposerError] =
    useState<EmbedComposerErrorKey | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const codeLanguages = useMemo(
    () =>
      CODE_LANG_VALUES.map((value) => ({
        value,
        label: t(`activity:comment.editor.codeLang.${value}`),
      })),
    [t],
  );
  // A ref, not state: `toShikiLanguage` is an editor dependency, and a new
  // one when Shiki finishes loading would rebuild the editor mid-typing
  // (losing focus). The refresh effect re-highlights once Shiki is ready.
  const availableShikiLanguagesRef = useRef(new Set<string>());
  const toShikiLanguage = useCallback((language: string) => {
    const normalized = language.toLowerCase();
    const alias = COMMENT_SHIKI_LANGUAGE_ALIASES[normalized];
    if (alias) return alias;
    if (availableShikiLanguagesRef.current.has(normalized)) return normalized;
    return "text";
  }, []);
  const getOverlayPosition = useCallback(
    (editorView: Editor["view"], pos: number) => {
      const coords = editorView.coordsAtPos(pos);
      const shellRect = editorShellRef.current?.getBoundingClientRect();

      if (slashMenuPosition === "fixed" || !shellRect) {
        return { top: coords.bottom + 8, left: coords.left };
      }

      return {
        top: coords.bottom - shellRect.top + 8,
        left: coords.left - shellRect.left,
      };
    },
    [slashMenuPosition],
  );

  useEffect(() => {
    taskIdRef.current = taskId;
    ensureTaskIdRef.current = ensureTaskId;
    uploadSurfaceRef.current = uploadSurface;
  }, [ensureTaskId, taskId, uploadSurface]);

  const insertUploadedAsset = useCallback(
    (
      activeEditor: Editor,
      asset: Awaited<ReturnType<typeof uploadTaskImage>>,
      range?: SlashRange,
    ) => {
      const chain = activeEditor.chain().focus();

      if (range) {
        chain.deleteRange(range);
      } else {
        const { selection } = activeEditor.state;
        if (!selection.empty) {
          chain.setTextSelection(selection.to);
        }
      }

      if (asset.kind === "image") {
        chain
          .setImage({
            src: asset.url,
            alt: asset.alt,
          })
          .run();
        return;
      }

      chain
        .insertContent({
          type: "attachmentCard",
          attrs: {
            url: asset.url,
            filename: asset.filename,
            mimeType: asset.mimeType,
            size: asset.size,
          },
        })
        .run();
    },
    [],
  );

  const handleAssetFileUploads = useCallback(
    async (files: File[], targetEditor?: Editor | null, range?: SlashRange) => {
      if (files.length === 0) return;
      if (!allowFileUploadsRef.current) {
        const message = fileUploadsDisabledMessageRef.current;
        if (message) toast.error(message);
        return;
      }
      if (!taskIdRef.current && onQueueFilesRef.current) {
        onQueueFilesRef.current(files);
        return;
      }
      const activeEditor = targetEditor || lastEditorRef.current;
      if (!activeEditor) {
        toast.error(t("activity:comment.editor.failedToUploadFile"));
        return;
      }
      const ensureTaskId = ensureTaskIdRef.current;
      const resolvedTaskId = taskIdRef.current ?? (await ensureTaskId?.());
      if (!resolvedTaskId) {
        // ensureTaskId explains its own refusals (no project, a draft).
        if (!ensureTaskId) {
          toast.error(t("activity:comment.editor.uploadsOnlyOnSavedTasks"));
        }
        return;
      }

      // The first file lands where it was dropped; each next one follows it.
      let insertAt = range;
      await uploadFilesWithProgress({
        files,
        t,
        upload: (file, signal) =>
          uploadTaskImage({
            taskId: resolvedTaskId,
            surface: uploadSurfaceRef.current,
            file,
            signal,
          }),
        onUploaded: (asset) => {
          if (activeEditor.isDestroyed) return false;
          insertUploadedAsset(activeEditor, asset, insertAt);
          insertAt = undefined;
          return undefined;
        },
        successMessage: (assets) =>
          assets.length > 1
            ? t("tasks:attachments.toast.attached", { count: assets.length })
            : assets[0]?.kind === "image"
              ? t("activity:comment.editor.imageUploaded")
              : t("activity:comment.editor.fileAttached"),
      });
    },
    [insertUploadedAsset, t],
  );

  const canUploadFiles =
    allowFileUploads && Boolean(taskId || ensureTaskId || onQueueFiles);

  const openImagePicker = useCallback(
    (activeEditor?: Editor | null, range?: SlashRange) => {
      pendingImageInsertRef.current = activeEditor
        ? { editor: activeEditor, range }
        : null;
      imageInputRef.current?.click();
    },
    [],
  );

  const hasFileDrag = useCallback((event: React.DragEvent<HTMLElement>) => {
    return Array.from(event.dataTransfer?.items || []).some(
      (item) => item.kind === "file",
    );
  }, []);

  const handleShellDragEnter = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (readOnly || disabled || !canUploadFiles || !hasFileDrag(event)) {
        return;
      }
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDragActive(true);
    },
    [canUploadFiles, disabled, hasFileDrag, readOnly],
  );

  const handleShellDragOver = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (readOnly || disabled || !canUploadFiles || !hasFileDrag(event)) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!isDragActive) {
        setIsDragActive(true);
      }
    },
    [canUploadFiles, disabled, hasFileDrag, isDragActive, readOnly],
  );

  const handleShellDragLeave = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (readOnly || disabled || !canUploadFiles || !hasFileDrag(event)) {
        return;
      }
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragActive(false);
      }
    },
    [canUploadFiles, disabled, hasFileDrag, readOnly],
  );

  const handleShellDrop = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (readOnly || disabled || !canUploadFiles || !hasFileDrag(event)) {
        return;
      }
      dragDepthRef.current = 0;
      setIsDragActive(false);
      // The text area took it already; a drop on the shell around it (the
      // padding, the attach button) is still meant for this editor.
      if (event.nativeEvent.defaultPrevented) return;
      event.preventDefault();
      void handleAssetFileUploads(Array.from(event.dataTransfer.files));
    },
    [canUploadFiles, disabled, handleAssetFileUploads, hasFileDrag, readOnly],
  );

  const slashCommands = useMemo<SlashCommand[]>(
    () => [
      {
        id: "paragraph",
        label: t("activity:comment.editor.slashParagraph"),
        group: "text",
        search: t("activity:comment.editor.searchParagraph"),
        run: (activeEditor, range) => {
          activeEditor.chain().focus().deleteRange(range).setParagraph().run();
        },
      },
      {
        id: "heading-2",
        label: t("activity:comment.editor.slashHeading"),
        group: "text",
        shortcut: "Ctrl Alt 2",
        search: t("activity:comment.editor.searchHeading"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleHeading({ level: 2 })
            .run();
        },
      },
      {
        id: "bullet-list",
        label: t("activity:comment.editor.slashBulletList"),
        group: "lists",
        shortcut: "Ctrl Alt 8",
        search: t("activity:comment.editor.searchBulletList"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleBulletList()
            .run();
        },
      },
      {
        id: "task-list",
        label: t("activity:comment.editor.slashTaskList"),
        group: "lists",
        search: t("activity:comment.editor.searchTaskList"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleTaskList()
            .run();
        },
      },
      {
        id: "ordered-list",
        label: t("activity:comment.editor.slashOrderedList"),
        group: "lists",
        shortcut: "Ctrl Alt 9",
        search: t("activity:comment.editor.searchOrderedList"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleOrderedList()
            .run();
        },
      },
      {
        id: "blockquote",
        label: t("activity:comment.editor.slashQuote"),
        group: "insert",
        search: t("activity:comment.editor.searchQuote"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleBlockquote()
            .run();
        },
      },
      calloutSlashCommand(t),
      {
        id: "code-block",
        label: t("activity:comment.editor.slashCodeBlock"),
        group: "insert",
        shortcut: "Ctrl Alt \\",
        search: t("activity:comment.editor.searchCodeBlock"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .toggleCodeBlock()
            .run();
        },
      },
      {
        id: "table",
        label: t("activity:comment.editor.slashTable"),
        group: "insert",
        search: t("activity:comment.editor.searchTable"),
        run: (activeEditor, range) => {
          activeEditor
            .chain()
            .focus()
            .deleteRange(range)
            .insertTable({ cols: 3, rows: 3 })
            .run();
        },
      },
      ...(canUploadFiles
        ? [
            {
              id: "file",
              label: t("activity:comment.editor.slashFile"),
              group: "insert" as const,
              search: t("activity:comment.editor.searchFile"),
              run: (activeEditor: Editor, range: SlashRange) => {
                activeEditor.chain().focus().deleteRange(range).run();
                openImagePicker(activeEditor);
              },
            },
          ]
        : []),
    ],
    [canUploadFiles, openImagePicker, t],
  );

  useEffect(() => {
    let mounted = true;

    void Promise.all([
      import("@/lib/shiki-highlighter").then(({ getSharedShikiHighlighter }) =>
        getSharedShikiHighlighter(),
      ),
      import("shiki"),
    ])
      .then(([instance, { bundledLanguages: languages }]) => {
        if (!mounted) return;
        shikiHighlighterRef.current = instance;
        availableShikiLanguagesRef.current = new Set(Object.keys(languages));
        setShikiHighlighter(instance);
      })
      .catch((err) => {
        // Shared initializer resets its cached promise on rejection so a
        // later attempt can retry. If this attempt also fails, swallow it
        // and render without syntax highlighting.
        console.error("Failed to initialize Shiki highlighter:", err);
      });

    return () => {
      mounted = false;
    };
  }, []);
  const filteredSlashCommands = useMemo(() => {
    const query = slashMenu?.query.trim().toLowerCase() || "";
    if (!query) return slashCommands;
    return slashCommands.filter(
      (command) =>
        command.label.toLowerCase().includes(query) ||
        command.search.includes(query),
    );
  }, [slashCommands, slashMenu?.query]);

  const editor = useEditor(
    {
      immediatelyRender: false,
      autofocus: autoFocus,
      editable: !readOnly && !disabled,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          trailingNode: false,
          codeBlock: {
            HTMLAttributes: { class: "margaya-tiptap-codeblock" },
          },
        }),
        Markdown.configure({
          markedOptions: {
            breaks: true,
            gfm: true,
          },
        }),
        ShikiCodeBlock.configure({
          highlighter: () => shikiHighlighterRef.current,
          resolveLanguage: toShikiLanguage,
          themeDark: "github-dark",
          themeLight: "github-light",
        }),
        MermaidBlock.configure({
          errorKey: "activity:comment.editor.mermaid.renderFailed",
        }),
        EmbedBlock,
        AttachmentCard,
        MargayaIssueLink,
        MargayaMention,
        MentionSuggestion.configure({
          getMembers: () => mentionMembersRef.current,
        }),
        TaskList,
        EditorImage.configure({
          HTMLAttributes: {
            class: "margaya-editor-image",
            loading: "lazy",
          },
        }),
        Callout,
        TaskItemWithCheckbox.configure({
          nested: true,
        }),
        Placeholder.configure({
          placeholder: resolvedPlaceholder,
        }),
        Table.configure({
          resizable: true,
        }),
        TableRow,
        TableHeader,
        TableCell,
      ],
      editorProps: {
        attributes: {
          class: cn(
            proseClassName || "margaya-comment-editor-prose",
            readOnly && "margaya-comment-editor-prose-readonly",
          ),
        },
        transformPastedHTML: officeListsToHtml,
        handlePaste: (view, event) => {
          if (readOnly || disabled) return false;

          const pastedFiles = Array.from(event.clipboardData?.files || []);

          if (pastedFiles.length > 0) {
            event.preventDefault();
            void handleAssetFileUploads(pastedFiles, editor);
            return true;
          }

          const plainText = event.clipboardData?.getData("text/plain") || "";
          const taskListNodes = parseTaskListMarkdownToNodes(plainText);
          if (taskListNodes) {
            event.preventDefault();
            const nodes = taskListNodes.map((node) =>
              view.state.schema.nodeFromJSON(node),
            );
            const fragment = Fragment.fromArray(nodes);
            view.dispatch(
              view.state.tr
                .replaceSelection(new Slice(fragment, 0, 0))
                .scrollIntoView(),
            );
            return true;
          }

          const pastedText = plainText.trim();
          if (!pastedText || /\s/.test(pastedText)) return false;

          const url = normalizeUrl(pastedText);
          if (!url) return false;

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

          if (!isYouTubeUrl(url)) return false;

          event.preventDefault();
          const { from } = view.state.selection;
          const linkMark = view.state.schema.marks.link?.create({ href: url });
          const linkText = view.state.schema.text(
            url,
            linkMark ? [linkMark] : [],
          );
          view.dispatch(
            view.state.tr
              .replaceSelectionWith(linkText, false)
              .scrollIntoView(),
          );
          const coords = getOverlayPosition(view, view.state.selection.from);
          setEmbedComposer({
            mode: "choice",
            url,
            top: coords.top,
            left: coords.left,
            linkRange: { from, to: from + url.length },
          });
          setEmbedComposerError(null);
          return true;
        },
        handleClick: (_view, _pos, event) => {
          if (!readOnlyRef.current) return false;
          const target = event.target as HTMLElement;
          const anchor = target.closest("a");
          if (anchor?.href) {
            window.open(anchor.href, "_blank", "noopener,noreferrer");
            return true;
          }
          return false;
        },
        handleDrop: (view, event) => {
          if (readOnly || disabled) return false;

          const droppedFiles = Array.from(event.dataTransfer?.files || []);

          if (droppedFiles.length === 0) return false;

          event.preventDefault();
          const coordinates = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });

          const dropRange = coordinates
            ? { from: coordinates.pos, to: coordinates.pos }
            : undefined;

          void handleAssetFileUploads(droppedFiles, editor, dropRange);
          return true;
        },
        handleTextInput: (view, _from, _to, text) => {
          if (readOnly || disabled || text !== "`") return false;

          const { state } = view;
          const { $from } = state.selection;
          if ($from.parent.type.name !== "paragraph") return false;

          const textBefore = $from.parent.textBetween(
            0,
            $from.parentOffset,
            "\0",
            "\0",
          );

          if (!/^\s*``$/.test(textBefore)) return false;

          const paragraphStart = $from.before();
          const codeBlock = state.schema.nodes.codeBlock?.create();
          if (!codeBlock) return false;

          const tr = state.tr.replaceWith(
            paragraphStart,
            paragraphStart + $from.parent.nodeSize,
            codeBlock,
          );

          tr.setSelection(
            TextSelection.near(tr.doc.resolve(paragraphStart + 1)),
          );
          view.dispatch(tr.scrollIntoView());
          return true;
        },
        handleKeyDown: (_view, event) => {
          if (!readOnly && !disabled && slashMenu) {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setSlashMenu((current) => {
                if (!current) return current;
                return {
                  ...current,
                  selectedIndex:
                    (current.selectedIndex + 1) %
                    Math.max(filteredSlashCommands.length, 1),
                };
              });
              return true;
            }

            if (event.key === "ArrowUp") {
              event.preventDefault();
              setSlashMenu((current) => {
                if (!current) return current;
                return {
                  ...current,
                  selectedIndex:
                    (current.selectedIndex -
                      1 +
                      Math.max(filteredSlashCommands.length, 1)) %
                    Math.max(filteredSlashCommands.length, 1),
                };
              });
              return true;
            }

            if (
              (event.key === "Enter" || event.key === "Tab") &&
              filteredSlashCommands.length
            ) {
              event.preventDefault();
              if (!editor) return true;
              const command =
                filteredSlashCommands[
                  Math.min(
                    slashMenu.selectedIndex,
                    filteredSlashCommands.length - 1,
                  )
                ];
              if (command) {
                command.run(editor, { from: slashMenu.from, to: slashMenu.to });
                setSlashMenu(null);
              }
              return true;
            }

            if (event.key === "Escape") {
              event.preventDefault();
              setSlashMenu(null);
              return true;
            }
          }

          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            const submit = onSubmitShortcutRef.current;
            if (!readOnly && !disabled && submit) {
              event.preventDefault();
              submit();
              return true;
            }
          }

          if (
            event.key === "Escape" &&
            !readOnly &&
            !disabled &&
            onCancelShortcutRef.current
          ) {
            event.preventDefault();
            onCancelShortcutRef.current();
            return true;
          }

          if (
            (event.metaKey || event.ctrlKey) &&
            event.key.toLowerCase() === "a" &&
            editor
          ) {
            const { state } = editor.view;
            const { $from } = state.selection;
            if ($from.parent.type.name === "codeBlock") {
              event.preventDefault();
              editor.view.dispatch(
                state.tr.setSelection(
                  TextSelection.create(state.doc, $from.start(), $from.end()),
                ),
              );
              return true;
            }
          }

          return false;
        },
      },
      onUpdate: ({ editor: activeEditor }) => {
        if (readOnly || disabled || !onChange || isSyncingRef.current) return;
        const markdown = normalizeCommentMarkdown(activeEditor.getMarkdown());
        latestValueRef.current = markdown;
        onChange(markdown);
      },
    },
    [handleAssetFileUploads, resolvedPlaceholder, toShikiLanguage],
  );

  // With immediatelyRender: false, TipTap's own autofocus runs before the
  // view is attached and does nothing, so focus once the editor exists. A
  // reply box that opens without focus sends typing to the page shortcuts.
  useEffect(() => {
    if (!autoFocus || !editor) return;
    const frame = requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.commands.focus("end");
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, editor]);

  useEffect(() => {
    if (!onAttachActionChange) return;

    onAttachActionChange(
      editor && canUploadFiles ? () => openImagePicker(editor) : null,
    );

    return () => {
      onAttachActionChange(null);
    };
  }, [canUploadFiles, editor, onAttachActionChange, openImagePicker]);

  useEffect(() => {
    if (!onUploadFilesChange) return;
    onUploadFilesChange(
      editor && canUploadFiles && !readOnly && !disabled
        ? (files) => void handleAssetFileUploads(files, editor)
        : null,
    );
    return () => {
      onUploadFilesChange(null);
    };
  }, [
    canUploadFiles,
    disabled,
    editor,
    handleAssetFileUploads,
    onUploadFilesChange,
    readOnly,
  ]);

  useEffect(() => {
    if (!editor || !shikiHighlighter) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(SHIKI_CODEBLOCK_REFRESH_META, true),
    );
  }, [editor, shikiHighlighter]);

  useEffect(() => {
    if (!editor || typeof document === "undefined") return;

    const root = document.documentElement;
    const refreshShikiTheme = () => {
      editor.view.dispatch(
        editor.state.tr.setMeta(SHIKI_CODEBLOCK_REFRESH_META, true),
      );
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.attributeName === "class") {
          refreshShikiTheme();
          break;
        }
      }
    });

    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
    };
  }, [editor]);

  const imagePreview = useImagePreview(
    editor,
    t("activity:comment.editor.previewImageAlt"),
  );

  const updateSlashMenu = useCallback(
    (activeEditor: Editor) => {
      if (readOnly || disabled) {
        setSlashMenu(null);
        return;
      }

      const { state, view } = activeEditor;
      const { selection } = state;
      if (!selection.empty) {
        setSlashMenu(null);
        return;
      }

      const { $from } = selection;
      if (!$from.parent.isTextblock) {
        setSlashMenu(null);
        return;
      }

      const textBefore = $from.parent.textBetween(
        0,
        $from.parentOffset,
        "\0",
        "\0",
      );

      const match = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
      if (!match) {
        setSlashMenu(null);
        return;
      }

      const query = match[1] || "";
      const matchText = match[0];
      const startsWithSpace = matchText.startsWith(" ");
      const slashOffset =
        $from.parentOffset - matchText.length + (startsWithSpace ? 1 : 0);
      const from = $from.start() + slashOffset;
      const to = from + matchText.trimStart().length;
      const { top, left } = getOverlayPosition(view, $from.pos);

      setSlashMenu((current) => ({
        from,
        to,
        query,
        top,
        left,
        selectedIndex: current?.query === query ? current.selectedIndex : 0,
      }));
    },
    [disabled, getOverlayPosition, readOnly],
  );

  useEffect(() => {
    if (!editor) return;
    const syncSlash = () => updateSlashMenu(editor);
    editor.on("selectionUpdate", syncSlash);
    editor.on("update", syncSlash);

    return () => {
      editor.off("selectionUpdate", syncSlash);
      editor.off("update", syncSlash);
    };
  }, [editor, updateSlashMenu]);

  useEffect(() => {
    if (!editor) return;
    // No update event: this runs before the value is loaded into a new
    // editor, and an update would report the still-empty document as an
    // edit (onChange("")), which blanked and autosaved stickies.
    editor.setEditable(!readOnly && !disabled, false);
  }, [disabled, editor, readOnly]);

  useEffect(() => {
    if (!editor) return;
    if (lastEditorRef.current !== editor) {
      hasHydratedRef.current = false;
      lastEditorRef.current = editor;
    }

    const incoming = normalizeCommentMarkdown(value || "");
    if (!hasHydratedRef.current) {
      isSyncingRef.current = true;
      latestValueRef.current = incoming;
      editor.commands.setContent(incoming, {
        emitUpdate: false,
        contentType: "markdown",
      });
      hasHydratedRef.current = true;
      queueMicrotask(() => {
        isSyncingRef.current = false;
        if (!editor.isDestroyed) onEditorReadyRef.current?.(editor);
      });
      return;
    }

    if (incoming === latestValueRef.current) return;
    isSyncingRef.current = true;
    editor.commands.setContent(incoming, {
      emitUpdate: false,
      contentType: "markdown",
    });
    latestValueRef.current = incoming;
    queueMicrotask(() => {
      isSyncingRef.current = false;
    });
  }, [editor, value]);

  const { openLinkDialog, linkDialog } = useEditorLinkDialog();
  const setLink = useCallback(() => {
    if (readOnly || disabled || !editor) return;
    openLinkDialog(editor);
  }, [disabled, editor, openLinkDialog, readOnly]);

  const resolveCodeBlockNodeData = useCallback(
    (pos: number) => {
      if (!editor) return null;
      const resolvedPos = editor.state.doc.resolve(
        Math.max(0, Math.min(pos, editor.state.doc.content.size)),
      );

      for (let depth = resolvedPos.depth; depth > 0; depth -= 1) {
        const node = resolvedPos.node(depth);
        if (node.type.name !== "codeBlock") continue;
        return {
          language: (node.attrs.language as string | undefined) || "auto",
          nodePos: resolvedPos.before(depth),
        };
      }

      return null;
    },
    [editor],
  );

  const updateHoveredCodeBlockFromElement = useCallback(
    (element: HTMLElement | null) => {
      if (!editor || !element) {
        if (!isCodeLanguageMenuOpen) {
          hoveredCodeBlockElementRef.current = null;
          setHoveredCodeBlock(null);
        }
        return;
      }

      const view = editor.view;
      const pos = view.posAtDOM(element, 0);
      const nodeData = resolveCodeBlockNodeData(pos);
      if (!nodeData) return;

      const rect = element.getBoundingClientRect();
      const shellRect = editorShellRef.current?.getBoundingClientRect();
      const top =
        slashMenuPosition === "fixed" || !shellRect
          ? rect.top + 6
          : rect.top - shellRect.top + 6;
      const left =
        slashMenuPosition === "fixed" || !shellRect
          ? rect.right - 12
          : rect.right - shellRect.left - 12;
      setHoveredCodeBlock((current) => {
        if (current?.nodePos !== nodeData.nodePos) {
          setIsCodeCopied(false);
        }

        return {
          language: nodeData.language.toLowerCase(),
          nodePos: nodeData.nodePos,
          top,
          left,
        };
      });
      hoveredCodeBlockElementRef.current = element;
    },
    [
      editor,
      isCodeLanguageMenuOpen,
      resolveCodeBlockNodeData,
      slashMenuPosition,
    ],
  );

  const setCodeLanguage = useCallback(
    (language: string) => {
      if (!editor || !hoveredCodeBlock) return;
      const resolvedLanguage = language === "auto" ? "" : language;
      const { nodePos } = hoveredCodeBlock;
      const node = editor.state.doc.nodeAt(nodePos);
      if (node?.type.name !== "codeBlock") return;

      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeMarkup(nodePos, undefined, {
            ...node.attrs,
            language: resolvedLanguage,
          });
          return true;
        })
        .run();

      setHoveredCodeBlock((current) =>
        current ? { ...current, language } : current,
      );
    },
    [editor, hoveredCodeBlock],
  );

  const activeCodeLanguageLabel = useMemo(() => {
    if (!hoveredCodeBlock) return t("activity:comment.editor.plaintext");
    if (hoveredCodeBlock.language === "auto")
      return t("activity:comment.editor.autoDetect");

    const match = codeLanguages.find(
      (option) => option.value === hoveredCodeBlock.language,
    );
    return match?.label || hoveredCodeBlock.language;
  }, [codeLanguages, hoveredCodeBlock, t]);

  useEffect(() => {
    if (!hoveredCodeBlock || isCodeLanguageMenuOpen) return;

    const syncPosition = () => {
      const element = hoveredCodeBlockElementRef.current;
      if (!element) return;
      updateHoveredCodeBlockFromElement(element);
    };

    window.addEventListener("scroll", syncPosition, true);
    window.addEventListener("resize", syncPosition);
    return () => {
      window.removeEventListener("scroll", syncPosition, true);
      window.removeEventListener("resize", syncPosition);
    };
  }, [
    hoveredCodeBlock,
    isCodeLanguageMenuOpen,
    updateHoveredCodeBlockFromElement,
  ]);

  const groupedSlashCommands = useMemo(
    () => [
      {
        title: t("activity:comment.editor.slashGroupText"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "text",
        ),
      },
      {
        title: t("activity:comment.editor.slashGroupLists"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "lists",
        ),
      },
      {
        title: t("activity:comment.editor.slashGroupInsert"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "insert",
        ),
      },
    ],
    [filteredSlashCommands, t],
  );

  const submitEmbedComposer = useCallback(
    (mode: "embed" | "link") => {
      if (!editor || !embedComposer) return;
      const url = normalizeUrl(embedComposer.url);
      if (!url) {
        setEmbedComposerError("embedErrorInvalidUrl");
        return;
      }

      const chain = editor.chain().focus();
      if (embedComposer.mode === "choice" && mode === "link") {
        setEmbedComposer(null);
        setEmbedComposerError(null);
        return;
      }

      if (embedComposer.linkRange) {
        chain.deleteRange(embedComposer.linkRange);
      } else if (embedComposer.range) {
        chain.deleteRange(embedComposer.range);
      }

      if (mode === "link") {
        chain
          .insertContent({
            type: "text",
            text: url,
            marks: [
              {
                type: "link",
                attrs: {
                  href: url,
                },
              },
            ],
          })
          .run();
      } else {
        if (!isYouTubeUrl(url)) {
          setEmbedComposerError("embedErrorYoutubeOnly");
          return;
        }
        chain
          .insertContent({
            type: "embedBlock",
            attrs: {
              url,
              mode: "embed",
            },
          })
          .run();
      }

      setEmbedComposer(null);
      setEmbedComposerError(null);
    },
    [editor, embedComposer],
  );

  useEffect(() => {
    if (!embedComposer) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!embedComposer) return;
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (embedComposer.mode === "choice") {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          return;
        }

        if (event.key === "Tab") {
          event.preventDefault();
          submitEmbedComposer("embed");
          return;
        }

        if (event.key === "Escape") {
          event.preventDefault();
          setEmbedComposer(null);
          setEmbedComposerError(null);
          return;
        }

        if (event.key === "Enter") {
          event.preventDefault();
          submitEmbedComposer("embed");
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setEmbedComposer(null);
        setEmbedComposerError(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [embedComposer, submitEmbedComposer]);

  const handleEditorMouseMove = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (disabled) return;
      const target = event.target as HTMLElement;
      if (target.closest(".margaya-codeblock-language")) return;
      const hovered = target.closest(
        "pre.margaya-tiptap-codeblock",
      ) as HTMLElement | null;

      if (!hovered) {
        if (!isCodeLanguageMenuOpen) {
          hoveredCodeBlockElementRef.current = null;
          setHoveredCodeBlock(null);
        }
        return;
      }

      if (codeLanguageHideTimeoutRef.current !== null) {
        window.clearTimeout(codeLanguageHideTimeoutRef.current);
        codeLanguageHideTimeoutRef.current = null;
      }
      updateHoveredCodeBlockFromElement(hovered);
    },
    [disabled, isCodeLanguageMenuOpen, updateHoveredCodeBlockFromElement],
  );

  const handleEditorMouseLeave = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const relatedTarget = event.relatedTarget;
      if (isInCodeBlockLanguagePicker(relatedTarget)) return;
      if (isCodeLanguageMenuOpen) return;

      if (codeLanguageHideTimeoutRef.current !== null) {
        window.clearTimeout(codeLanguageHideTimeoutRef.current);
      }

      codeLanguageHideTimeoutRef.current = window.setTimeout(() => {
        codeLanguageHideTimeoutRef.current = null;
        const pickerIsHovered = Boolean(
          document.querySelector(".margaya-codeblock-language:hover"),
        );
        if (pickerIsHovered || isCodeLanguageMenuOpen) return;

        hoveredCodeBlockElementRef.current = null;
        setHoveredCodeBlock(null);
      }, 40);
    },
    [isCodeLanguageMenuOpen],
  );

  useEffect(() => {
    return () => {
      if (codeLanguageHideTimeoutRef.current !== null) {
        window.clearTimeout(codeLanguageHideTimeoutRef.current);
      }
      if (codeCopyResetTimeoutRef.current !== null) {
        window.clearTimeout(codeCopyResetTimeoutRef.current);
      }
    };
  }, []);

  const copyHoveredCodeBlock = useCallback(async () => {
    if (!editor || !hoveredCodeBlock) return;
    const node = editor.state.doc.nodeAt(hoveredCodeBlock.nodePos);
    if (node?.type.name !== "codeBlock") return;

    const content = node.textContent || "";
    if (!content) return;

    try {
      await navigator.clipboard.writeText(content);
      setIsCodeCopied(true);
      if (codeCopyResetTimeoutRef.current !== null) {
        window.clearTimeout(codeCopyResetTimeoutRef.current);
      }
      codeCopyResetTimeoutRef.current = window.setTimeout(() => {
        setIsCodeCopied(false);
        codeCopyResetTimeoutRef.current = null;
      }, 1400);
    } catch (_error) {
      // ignore clipboard write failures
    }
  }, [editor, hoveredCodeBlock]);

  return (
    <section
      ref={editorShellRef}
      aria-label={
        readOnly
          ? t("activity:comment.editor.ariaCommentContent")
          : t("activity:comment.editor.ariaCommentEditor")
      }
      className={cn(
        "margaya-comment-editor-shell",
        isDragActive && "is-drag-active",
        readOnly && "margaya-comment-editor-shell-readonly",
        className,
      )}
      onDragEnter={handleShellDragEnter}
      onDragOver={handleShellDragOver}
      onDragLeave={handleShellDragLeave}
      onDrop={handleShellDrop}
    >
      {!readOnly && !disabled && (
        <input
          ref={imageInputRef}
          type="file"
          multiple
          className="sr-only"
          // The attach button and the File command are the way in.
          tabIndex={-1}
          aria-hidden
          data-testid="comment-editor-file-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Picking the same file again must fire change again.
            event.target.value = "";
            if (files.length === 0) return;

            const pendingInsert = pendingImageInsertRef.current;
            pendingImageInsertRef.current = null;
            void handleAssetFileUploads(
              files,
              pendingInsert?.editor,
              pendingInsert?.range,
            );
          }}
        />
      )}
      {editor && hoveredCodeBlock && !disabled && (
        <div
          className="margaya-codeblock-language"
          style={{
            top: hoveredCodeBlock.top,
            left: hoveredCodeBlock.left,
            position: slashMenuPosition,
          }}
        >
          <button
            type="button"
            className="margaya-codeblock-language-trigger margaya-codeblock-copy-trigger"
            aria-label={
              isCodeCopied
                ? t("activity:comment.editor.ariaCopied")
                : t("activity:comment.editor.ariaCopyCode")
            }
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              void copyHoveredCodeBlock();
            }}
          >
            {isCodeCopied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
            <span>
              {isCodeCopied
                ? t("activity:comment.editor.copied")
                : t("activity:comment.editor.copy")}
            </span>
          </button>
          {!readOnly && (
            <DropdownMenu
              open={isCodeLanguageMenuOpen}
              onOpenChange={setIsCodeLanguageMenuOpen}
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="margaya-codeblock-language-trigger"
                >
                  <span className="truncate">{activeCodeLanguageLabel}</span>
                  <ChevronDown className="size-3.5 opacity-70" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                side="bottom"
                sideOffset={6}
                className="max-h-72 w-48 overflow-y-auto"
              >
                <DropdownMenuRadioGroup
                  value={hoveredCodeBlock.language}
                  onValueChange={setCodeLanguage}
                >
                  <DropdownMenuRadioItem value="auto">
                    {t("activity:comment.editor.autoDetect")}
                  </DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {codeLanguages.map(({ value, label }) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      {editor && !readOnly && !disabled && showBubbleMenu && (
        <BubbleMenu
          editor={editor}
          className="margaya-comment-editor-bubble"
          shouldShow={({ editor: activeEditor, from, to }) => {
            if (activeEditor.isActive("embedBlock")) return false;
            if (activeEditor.isActive("image")) return false;
            if (activeEditor.isEmpty) return false;
            return from !== to;
          }}
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("bold") && "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("italic") && "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("underline") &&
                "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <UnderlineIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("bulletList") &&
                "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("taskList") && "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <ListTodo className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("orderedList") &&
                "bg-accent text-accent-foreground",
            )}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              editor.isActive("link") && "bg-accent text-accent-foreground",
            )}
            onClick={setLink}
          >
            <Link2 className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="margaya-comment-editor-bubble-btn"
            onClick={() => openImagePicker(editor)}
          >
            <Paperclip className="size-3.5" />
          </Button>
        </BubbleMenu>
      )}
      {editor && !readOnly && !disabled && showBubbleMenu && (
        <BubbleMenu
          editor={editor}
          pluginKey="margaya-comment-table-bubble"
          className="margaya-comment-editor-bubble"
          shouldShow={({ editor: activeEditor, from, to }) =>
            activeEditor.isActive("table") && from === to
          }
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="margaya-comment-editor-bubble-btn"
            title={t("activity:comment.editor.table.addColumnBefore", {
              defaultValue: "Insert column left",
            })}
            onClick={() => editor.chain().focus().addColumnBefore().run()}
          >
            <BetweenVerticalStart className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="margaya-comment-editor-bubble-btn"
            title={t("activity:comment.editor.table.addColumnAfter", {
              defaultValue: "Insert column right",
            })}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            <BetweenVerticalEnd className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              "text-destructive",
            )}
            title={t("activity:comment.editor.table.deleteColumn", {
              defaultValue: "Delete column",
            })}
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            <Columns3 className="size-3.5" />
          </Button>
          <span className="margaya-tiptap-bubble-separator" />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="margaya-comment-editor-bubble-btn"
            title={t("activity:comment.editor.table.addRowBefore", {
              defaultValue: "Insert row above",
            })}
            onClick={() => editor.chain().focus().addRowBefore().run()}
          >
            <BetweenHorizontalStart className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="margaya-comment-editor-bubble-btn"
            title={t("activity:comment.editor.table.addRowAfter", {
              defaultValue: "Insert row below",
            })}
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            <BetweenHorizontalEnd className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              "text-destructive",
            )}
            title={t("activity:comment.editor.table.deleteRow", {
              defaultValue: "Delete row",
            })}
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            <Rows3 className="size-3.5" />
          </Button>
          <span className="margaya-tiptap-bubble-separator" />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "margaya-comment-editor-bubble-btn",
              "text-destructive",
            )}
            title={t("activity:comment.editor.table.deleteTable", {
              defaultValue: "Delete table",
            })}
            onClick={() => editor.chain().focus().deleteTable().run()}
          >
            <Grid2x2X className="size-3.5" />
          </Button>
        </BubbleMenu>
      )}
      {slashMenu && !readOnly && !disabled && (
        <div
          className="margaya-tiptap-slash-menu"
          style={{
            top: slashMenu.top,
            left: slashMenu.left,
            position: slashMenuPosition,
          }}
        >
          {filteredSlashCommands.length > 0 ? (
            groupedSlashCommands.map((group) => {
              if (!group.items.length) return null;
              return (
                <div key={group.title} className="margaya-tiptap-slash-group">
                  <div className="margaya-tiptap-slash-group-title">
                    {group.title}
                  </div>
                  {group.items.map((command) => {
                    const index = filteredSlashCommands.findIndex(
                      (candidate) => candidate.id === command.id,
                    );
                    return (
                      <button
                        key={command.id}
                        type="button"
                        className={cn(
                          "margaya-tiptap-slash-item",
                          slashMenu.selectedIndex === index && "is-selected",
                        )}
                        onMouseEnter={() =>
                          setSlashMenu((current) =>
                            current
                              ? { ...current, selectedIndex: index }
                              : current,
                          )
                        }
                        onMouseDown={(event) => {
                          event.preventDefault();
                          if (!editor) return;
                          command.run(editor, {
                            from: slashMenu.from,
                            to: slashMenu.to,
                          });
                          setSlashMenu(null);
                        }}
                      >
                        <span className="margaya-tiptap-slash-label">
                          {command.label}
                        </span>
                        {command.shortcut && (
                          <span className="margaya-tiptap-slash-shortcut">
                            {command.shortcut}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          ) : (
            <div className="margaya-tiptap-slash-empty">
              {t("activity:comment.editor.noCommands")}
            </div>
          )}
        </div>
      )}
      {editor && embedComposer && (
        <div
          className="margaya-embed-composer"
          style={{
            top: embedComposer.top,
            left: embedComposer.left,
            position: slashMenuPosition,
          }}
        >
          {embedComposer.mode === "choice" ? (
            <div className="margaya-embed-choice-menu">
              <button
                type="button"
                className="margaya-embed-choice-item is-primary"
                onMouseDown={(event) => {
                  event.preventDefault();
                  submitEmbedComposer("embed");
                }}
              >
                <span>{t("activity:comment.editor.embedVideo")}</span>
                <span className="margaya-embed-choice-hint">
                  {t("activity:comment.editor.hintTab")}
                </span>
              </button>
              <button
                type="button"
                className="margaya-embed-choice-item"
                onMouseDown={(event) => {
                  event.preventDefault();
                  setEmbedComposer(null);
                  setEmbedComposerError(null);
                }}
              >
                <span>{t("activity:comment.editor.keepAsLink")}</span>
                <span className="margaya-embed-choice-hint">
                  {t("activity:comment.editor.hintEsc")}
                </span>
              </button>
            </div>
          ) : (
            <form
              className="margaya-embed-composer-form"
              onSubmit={(event) => {
                event.preventDefault();
                submitEmbedComposer("embed");
              }}
            >
              <Input
                size="sm"
                value={embedComposer.url}
                onChange={(event) => {
                  setEmbedComposer((current) =>
                    current ? { ...current, url: event.target.value } : current,
                  );
                  if (embedComposerError) setEmbedComposerError(null);
                }}
                placeholder={t("activity:comment.editor.pasteUrl")}
                autoFocus
              />
              <div className="margaya-embed-composer-actions">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => submitEmbedComposer("link")}
                >
                  {t("activity:comment.editor.asLink")}
                </Button>
                <Button type="submit" size="xs">
                  {t("activity:comment.editor.embed")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setEmbedComposer(null);
                    setEmbedComposerError(null);
                  }}
                >
                  {t("common:actions.cancel")}
                </Button>
              </div>
              {embedComposerError && (
                <p className="margaya-embed-composer-error">
                  {t(`activity:comment.editor.${embedComposerError}`)}
                </p>
              )}
            </form>
          )}
        </div>
      )}
      <EditorContent
        editor={editor}
        className={cn("margaya-comment-editor-content", contentClassName)}
        onMouseMove={handleEditorMouseMove}
        onMouseLeave={handleEditorMouseLeave}
      />
      {!readOnly && !disabled && canUploadFiles && showQuickAttachButton && (
        <button
          type="button"
          className="margaya-editor-quick-attach"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => openImagePicker(editor)}
          aria-label={t("activity:comment.attachFile")}
          title={t("activity:comment.attachFile")}
        >
          <Paperclip className="size-3.5" />
        </button>
      )}
      {isDragActive && (
        <div className="margaya-editor-drop-indicator">
          <span>{t("activity:comment.editor.dropImageToUpload")}</span>
        </div>
      )}
      {imagePreview.dialog}
      {linkDialog}
    </section>
  );
}
