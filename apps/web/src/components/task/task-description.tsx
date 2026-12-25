import { useRouter } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  Braces,
  Check,
  ChevronDown,
  Code,
  Columns3,
  Copy,
  Grid2x2X,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Paperclip,
  Quote,
  Rows3,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
} from "lucide-react";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { Highlighter } from "shiki";
import { EditorAiBubbleButton } from "@/components/editor/ai/editor-ai-menu";
import EditorAiPreview from "@/components/editor/ai/editor-ai-preview";
import { useEditorAi } from "@/components/editor/ai/use-editor-ai";
import { calloutSlashCommand } from "@/components/editor/callout-slash-command";
import { useEditorLinkDialog } from "@/components/editor/editor-link-dialog";
import { Callout } from "@/components/editor/extensions/callout";
import { EditorImage } from "@/components/editor/extensions/editor-image";
import { MargayaEditorTable } from "@/components/editor/extensions/table-tools";
import { useImagePreview } from "@/components/editor/image-preview-dialog";
import TableHandles from "@/components/editor/table-handles";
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
import { useUpdateTaskDescription } from "@/hooks/mutations/task/use-update-task-description";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import useGetTask from "@/hooks/queries/task/use-get-task";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useMentionMembers } from "@/hooks/use-mention-members";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { aiTextKeys, markAiText } from "@/lib/ai/provenance";
import { cn } from "@/lib/cn";
import { descriptionConflictOf } from "@/lib/description-conflict";
import { parseTaskListMarkdownToNodes } from "@/lib/editor-task-list-paste";
import {
  extractIssueKeyFromUrl,
  extractTaskIdFromUrl,
  isYouTubeUrl,
  normalizeUrl,
} from "@/lib/editor-url-utils";
import { isInCodeBlockLanguagePicker } from "@/lib/is-in-codeblock-language-picker";
import { officeListsToHtml } from "@/lib/office-paste";
import { toast } from "@/lib/toast";
import { uploadFilesWithProgress } from "@/lib/upload-files";
import { uploadTaskImage } from "@/lib/upload-task-image";
import DescriptionConflict from "./description-conflict";
import { AttachmentCard } from "./extensions/attachment-card";
import { EmbedBlock } from "./extensions/embed-block";
import { MargayaIssueLink } from "./extensions/margaya-issue-link";
import { MargayaMention } from "./extensions/margaya-mention";
import type { MentionMember } from "./extensions/mention-list";
import { MentionSuggestion } from "./extensions/mention-suggestion";
import { MermaidBlock } from "./extensions/mermaid-block";
import {
  SHIKI_CODEBLOCK_REFRESH_META,
  ShikiCodeBlock,
} from "./extensions/shiki-code-block";
import { TaskItemWithCheckbox } from "./extensions/task-item-with-checkbox";
import {
  resolveTaskEdit,
  saveTaskEdit,
  setStoredText,
  taskEditKey,
  unsavedTaskEdit,
  useTaskEditConflict,
} from "./task-edit-saves";
import "tippy.js/dist/tippy.css";

type TaskDescriptionProps = {
  taskId: string;
};

type HoveredCodeBlock = {
  language: string;
  nodePos: number;
  top: number;
  left: number;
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

const DESCRIPTION_SAVE_DEBOUNCE_MS = 700;

function formatMarkdown(markdown: string) {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n{2,}$/g, "\n");
}

function resetUndoHistory(editor: Editor) {
  const { schema, plugins, doc } = editor.state;
  editor.view.updateState(
    EditorState.create({
      schema,
      plugins,
      doc,
    }),
  );
}

function setContentWithoutUndoStep(editor: Editor, content: string) {
  editor
    .chain()
    .command(({ tr }) => {
      tr.setMeta("addToHistory", false);
      return true;
    })
    .setContent(content, {
      emitUpdate: false,
      contentType: "markdown",
    })
    .run();
}

type EmbedComposerState = {
  mode: "choice" | "input";
  url: string;
  top: number;
  left: number;
  linkRange?: { from: number; to: number };
  range?: SlashRange;
};

const CODE_LANGUAGE_OPTIONS = [
  { value: "bash", label: "Bash" },
  { value: "csharp", label: "C#" },
  { value: "cpp", label: "C++" },
  { value: "css", label: "CSS" },
  { value: "clojure", label: "Clojure" },
  { value: "cypher", label: "Cypher" },
  { value: "dart", label: "Dart" },
  { value: "diff", label: "Diff" },
  { value: "elixir", label: "Elixir" },
  { value: "excel", label: "Excel" },
  { value: "go", label: "Golang" },
  { value: "graphql", label: "GraphQL" },
  { value: "html", label: "HTML" },
  { value: "haskell", label: "Haskell" },
  { value: "json", label: "JSON" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "kotlin", label: "Kotlin" },
  { value: "makefile", label: "Makefile" },
  { value: "markdown", label: "Markdown" },
  { value: "mermaid", label: "Mermaid" },
  { value: "ocaml", label: "OCaml" },
  { value: "php", label: "PHP" },
  { value: "perl", label: "Perl" },
  { value: "plaintext", label: "Plaintext" },
  { value: "python", label: "Python" },
  { value: "r", label: "R" },
  { value: "reasonml", label: "ReasonML" },
  { value: "ruby", label: "Ruby" },
  { value: "rust", label: "Rust" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "toml", label: "TOML" },
  { value: "terraform", label: "Terraform" },
  { value: "typescript", label: "TypeScript" },
  { value: "xml", label: "XML" },
  { value: "yaml", label: "YAML" },
];

const SHIKI_LANGUAGE_ALIASES: Record<string, string> = {
  excel: "csv",
  plaintext: "text",
  reasonml: "ocaml",
};

const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: "paragraph",
    label: "Text",
    group: "text",
    search: "text paragraph normal",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).setParagraph().run();
    },
  },
  {
    id: "heading-2",
    label: "Heading",
    group: "text",
    shortcut: "Ctrl Alt 2",
    search: "heading title h2",
    run: (editor, range) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .toggleHeading({ level: 2 })
        .run();
    },
  },
  {
    id: "bullet-list",
    label: "Bulleted list",
    group: "lists",
    shortcut: "Ctrl Alt 8",
    search: "list bullet unordered",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).toggleBulletList().run();
    },
  },
  {
    id: "task-list",
    label: "To-do list",
    group: "lists",
    search: "todo to-do checklist checkbox task list",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).toggleTaskList().run();
    },
  },
  {
    id: "ordered-list",
    label: "Numbered list",
    group: "lists",
    shortcut: "Ctrl Alt 9",
    search: "list ordered numbered",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).toggleOrderedList().run();
    },
  },
  {
    id: "blockquote",
    label: "Quote",
    group: "insert",
    search: "quote blockquote",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).toggleBlockquote().run();
    },
  },
  {
    id: "code-block",
    label: "Code block",
    group: "insert",
    shortcut: "Ctrl Alt \\",
    search: "code snippet",
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
    },
  },
  {
    id: "table",
    label: "Table",
    group: "insert",
    search: "table grid",
    run: (editor, range) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ cols: 3, rows: 3 })
        .run();
    },
  },
];

export default function TaskDescription({ taskId }: TaskDescriptionProps) {
  const { t } = useTranslation();
  // Mentions use the comment editor's node, so the API indexes and notifies
  // description mentions the same way.
  const { data: activeWorkspace } = useActiveWorkspace();
  const activeWorkspaceIdRef = useRef("");
  activeWorkspaceIdRef.current = activeWorkspace?.id ?? "";
  const mentionMembersRef = useRef<MentionMember[]>([]);
  mentionMembersRef.current = useMentionMembers(activeWorkspace?.id ?? "");
  const { data: task } = useGetTask(taskId);
  const { mutateAsync: updateTaskDescription } = useUpdateTaskDescription();
  const conflict = useTaskEditConflict(taskEditKey("description", taskId));
  // Null without a router (tests, previews): only a message's link needs it.
  const router = useRouter({ warn: false });
  const { canUpdateTasks } = useWorkspacePermission();
  const canEdit = canUpdateTasks();
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;

  const editorShellRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const taskRef = useRef(task);
  const taskIdRef = useRef(taskId);
  const updateTaskRef = useRef(updateTaskDescription);
  const activeTaskIdRef = useRef<string | null>(null);
  const lastEditorRef = useRef<Editor | null>(null);
  const pendingImageInsertRef = useRef<{
    editor: Editor;
    range?: SlashRange;
    taskId: string;
  } | null>(null);
  const hasHydratedRef = useRef(false);
  const isSyncingExternalContentRef = useRef(false);
  const latestSyncedMarkdownRef = useRef("");
  const hoveredCodeBlockElementRef = useRef<HTMLElement | null>(null);
  const [hoveredCodeBlock, setHoveredCodeBlock] =
    useState<HoveredCodeBlock | null>(null);
  const [isCodeLanguageMenuOpen, setIsCodeLanguageMenuOpen] = useState(false);
  const codeCopyResetTimeoutRef = useRef<number | null>(null);
  const [isCodeCopied, setIsCodeCopied] = useState(false);
  const [shikiHighlighter, setShikiHighlighter] = useState<Highlighter | null>(
    null,
  );
  const shikiHighlighterRef = useRef<Highlighter | null>(null);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [embedComposer, setEmbedComposer] = useState<EmbedComposerState | null>(
    null,
  );
  const [embedComposerError, setEmbedComposerError] = useState("");
  const [isDragActive, setIsDragActive] = useState(false);
  const slashMenuRef = useRef<SlashMenuState | null>(null);

  useLayoutEffect(() => {
    taskRef.current = task;
    taskIdRef.current = taskId;
    updateTaskRef.current = updateTaskDescription;
  }, [task, taskId, updateTaskDescription]);

  const [shikiSupportedLanguages, setShikiSupportedLanguages] = useState(
    () => new Set<string>(["text"]),
  );
  const toShikiLanguage = useCallback(
    (language: string) => SHIKI_LANGUAGE_ALIASES[language] || language,
    [],
  );
  const codeLanguages = useMemo(
    () =>
      CODE_LANGUAGE_OPTIONS.filter(({ value }) =>
        shikiSupportedLanguages.has(toShikiLanguage(value)),
      ).map(({ value, label }) => ({
        value,
        label: t(`tasks:detail.editor.languages.${value}`, {
          defaultValue: label,
        }),
      })),
    [shikiSupportedLanguages, t, toShikiLanguage],
  );
  const getOverlayPosition = useCallback(
    (editorView: Editor["view"], pos: number) => {
      const coords = editorView.coordsAtPos(pos);
      const shellRect = editorShellRef.current?.getBoundingClientRect();

      if (!shellRect) {
        return { top: coords.bottom + 8, left: coords.left };
      }

      return {
        top: coords.bottom - shellRect.top + 8,
        left: coords.left - shellRect.left,
      };
    },
    [],
  );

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
      if (!canEditRef.current || files.length === 0) return;
      const activeEditor = targetEditor || lastEditorRef.current;

      if (!activeEditor) {
        toast.error(t("tasks:detail.editor.upload.failed"));
        return;
      }

      const uploadTaskId = taskIdRef.current;
      // The first file lands where it was dropped; each next one follows it.
      let insertAt = range;
      await uploadFilesWithProgress({
        files,
        t,
        upload: (file, signal) =>
          uploadTaskImage({
            taskId: uploadTaskId,
            surface: "description",
            file,
            signal,
          }),
        onUploaded: (asset) => {
          // Another task opened in this editor meanwhile: keep it clean.
          if (activeEditor.isDestroyed || taskIdRef.current !== uploadTaskId) {
            return false;
          }
          insertUploadedAsset(activeEditor, asset, insertAt);
          insertAt = undefined;
          return undefined;
        },
        successMessage: (assets) =>
          assets.length > 1
            ? t("tasks:attachments.toast.attached", { count: assets.length })
            : assets[0]?.kind === "image"
              ? t("tasks:detail.editor.upload.imageSuccess")
              : t("tasks:detail.editor.upload.fileSuccess"),
      });
    },
    [insertUploadedAsset, t],
  );

  const openImagePicker = useCallback(
    (activeEditor?: Editor | null, range?: SlashRange) => {
      if (!canEditRef.current) return;
      pendingImageInsertRef.current = activeEditor
        ? { editor: activeEditor, range, taskId: taskIdRef.current }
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
      if (!canEditRef.current || !taskId || !hasFileDrag(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDragActive(true);
    },
    [hasFileDrag, taskId],
  );

  const handleShellDragOver = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!canEditRef.current || !taskId || !hasFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!isDragActive) {
        setIsDragActive(true);
      }
    },
    [hasFileDrag, isDragActive, taskId],
  );

  const handleShellDragLeave = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!canEditRef.current || !taskId || !hasFileDrag(event)) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragActive(false);
      }
    },
    [hasFileDrag, taskId],
  );

  const handleShellDrop = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!canEditRef.current || !taskId || !hasFileDrag(event)) return;
      dragDepthRef.current = 0;
      setIsDragActive(false);
      // The text area took it already; a drop on the shell around it (the
      // padding, the attach button) is still meant for this description.
      if (event.nativeEvent.defaultPrevented) return;
      event.preventDefault();
      void handleAssetFileUploads(Array.from(event.dataTransfer.files));
    },
    [handleAssetFileUploads, hasFileDrag, taskId],
  );

  const slashCommands = useMemo(
    () => [
      ...SLASH_COMMANDS.map((command) => ({
        ...command,
        label: t(`tasks:detail.editor.slash.commands.${command.id}`, {
          defaultValue: command.label,
        }),
      })),
      calloutSlashCommand(t),
      {
        id: "file",
        label: t("tasks:detail.editor.slash.commands.file"),
        group: "insert" as const,
        search: "file attachment image photo picture upload",
        run: (activeEditor: Editor, range: SlashRange) => {
          activeEditor.chain().focus().deleteRange(range).run();
          openImagePicker(activeEditor);
        },
      },
    ],
    [openImagePicker, t],
  );

  useEffect(() => {
    let isDisposed = false;

    void Promise.all([
      import("@/lib/shiki-highlighter").then(({ getSharedShikiHighlighter }) =>
        getSharedShikiHighlighter(),
      ),
      import("shiki"),
    ])
      .then(([nextHighlighter, { bundledLanguages: languages }]) => {
        shikiHighlighterRef.current = nextHighlighter;
        if (!isDisposed) {
          setShikiHighlighter(nextHighlighter);
          setShikiSupportedLanguages(
            new Set([...Object.keys(languages), "text"]),
          );
        }
      })
      .catch((error) => {
        console.error("Failed to initialize Shiki highlighter:", error);
      });

    return () => {
      isDisposed = true;
    };
  }, []);

  const scheduleDescriptionSave = useCallback(
    (markdown: string, editedTask = taskRef.current) => {
      if (!canEditRef.current || !editedTask) return;

      saveTaskEdit(
        taskEditKey("description", editedTask.id),
        markdown,
        {
          send: (value, { basedOn, replacesConflict }) => {
            const latestTask = taskRef.current;
            const base =
              latestTask?.id === editedTask.id ? latestTask : editedTask;
            return updateTaskRef.current({
              ...base,
              description: value,
              basedOn,
              newVersion: replacesConflict,
            });
          },
          notifyFailed: (retry) =>
            toast.error(
              navigator.onLine === false
                ? t("tasks:detail.saveError.offline")
                : t("tasks:detail.saveError.description"),
              {
                persistent: true,
                action: {
                  label: t("tasks:detail.saveError.retry"),
                  onClick: retry,
                },
              },
            ),
          conflictOf: descriptionConflictOf,
          notifyConflict: () =>
            toast.warning(
              t("tasks:detail.conflict.elsewhere", { title: editedTask.title }),
              {
                persistent: true,
                action: {
                  label: t("tasks:detail.conflict.open"),
                  onClick: () =>
                    void router?.navigate({
                      to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
                      params: {
                        workspaceId: activeWorkspaceIdRef.current,
                        projectId: editedTask.projectId,
                        taskId: editedTask.id,
                      },
                    }),
                },
              },
            ),
          dismissFailed: toast.dismiss,
        },
        DESCRIPTION_SAVE_DEBOUNCE_MS,
      );
    },
    [router, t],
  );

  const editor = useEditor(
    {
      immediatelyRender: false,
      extensions: [
        StarterKit.configure({
          codeBlock: {
            HTMLAttributes: { class: "margaya-tiptap-codeblock" },
          },
          trailingNode: false,
          heading: { levels: [1, 2, 3] },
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
        MermaidBlock,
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
          placeholder: t("tasks:detail.editor.placeholder"),
        }),
        MargayaEditorTable.configure({
          resizable: true,
        }),
        TableRow,
        TableHeader,
        TableCell,
      ],
      editorProps: {
        attributes: {
          class: "margaya-tiptap-prose",
        },
        transformPastedHTML: officeListsToHtml,
        handlePaste: (view, event) => {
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
          setEmbedComposerError("");
          return true;
        },
        handleDrop: (view, event) => {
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
          if (text !== "`") return false;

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
        handleKeyDown: (view, event) => {
          if (
            !(
              (event.metaKey || event.ctrlKey) &&
              event.key.toLowerCase() === "a"
            )
          ) {
            return false;
          }

          const { state } = view;
          const { $from } = state.selection;
          if ($from.parent.type.name !== "codeBlock") {
            return false;
          }

          event.preventDefault();
          view.dispatch(
            state.tr.setSelection(
              TextSelection.create(state.doc, $from.start(), $from.end()),
            ),
          );
          return true;
        },
      },
      onUpdate: ({ editor: activeEditor }) => {
        if (!canEditRef.current || isSyncingExternalContentRef.current) return;
        const markdown = formatMarkdown(activeEditor.getMarkdown());
        if (markdown === latestSyncedMarkdownRef.current) return;
        latestSyncedMarkdownRef.current = markdown;
        scheduleDescriptionSave(markdown);
      },
    },
    [getOverlayPosition, handleAssetFileUploads, t, toShikiLanguage],
  );

  useEffect(() => {
    if (!editor || !shikiHighlighter) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(SHIKI_CODEBLOCK_REFRESH_META, true),
    );
  }, [editor, shikiHighlighter]);

  // Toggle Tiptap's editable flag based on workspace permission. When the
  // user can't update tasks, the description renders as read-only: slash
  // menus, paste handlers, and toolbar buttons all become no-ops because
  // the editor refuses content mutations.
  useEffect(() => {
    if (!editor) return;
    // No update event: toggling editability is not an edit.
    editor.setEditable(canEdit, false);
  }, [editor, canEdit]);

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
    t("tasks:detail.editor.previewImage"),
  );

  // Editor block AI, for editors of a task whose project has AI on.
  const { available: aiAvailable } = useAiAvailability(task?.projectId ?? null);
  const aiTarget = useMemo(
    () => ({ kind: "task" as const, id: taskId }),
    [taskId],
  );
  const ai = useEditorAi({
    editor,
    workspaceId: activeWorkspace?.id ?? "",
    target: aiTarget,
    // The next description save carries the AI-generated label.
    onApplied: () =>
      markAiText(aiTextKeys.taskDescription(taskId), "editor_assist"),
  });
  const aiEnabled = aiAvailable && canEdit && Boolean(task?.projectId);

  useEffect(() => {
    slashMenuRef.current = slashMenu;
  }, [slashMenu]);

  const { openLinkDialog, linkDialog } = useEditorLinkDialog();
  const setLink = useCallback(
    (prefilledUrl?: string) => {
      if (!canEditRef.current || !editor) return;
      openLinkDialog(editor, prefilledUrl);
    },
    [editor, openLinkDialog],
  );

  const filteredSlashCommands = useMemo(() => {
    const query = slashMenu?.query.trim().toLowerCase() || "";
    if (!query) return slashCommands;
    return slashCommands.filter(
      (command) =>
        command.label.toLowerCase().includes(query) ||
        command.search.includes(query),
    );
  }, [slashCommands, slashMenu?.query]);

  const filteredSlashCommandsRef = useRef<SlashCommand[]>(
    filteredSlashCommands,
  );
  useEffect(() => {
    filteredSlashCommandsRef.current = filteredSlashCommands;
  }, [filteredSlashCommands]);

  const groupedSlashCommands = useMemo(
    () => [
      {
        title: t("tasks:detail.editor.slash.groups.text"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "text",
        ),
      },
      {
        title: t("tasks:detail.editor.slash.groups.lists"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "lists",
        ),
      },
      {
        title: t("tasks:detail.editor.slash.groups.insert"),
        items: filteredSlashCommands.filter(
          (command) => command.group === "insert",
        ),
      },
    ],
    [filteredSlashCommands, t],
  );

  const runSlashCommand = useCallback(
    (command: SlashCommand) => {
      if (!canEditRef.current || !editor || !slashMenuRef.current) return;
      command.run(editor, {
        from: slashMenuRef.current.from,
        to: slashMenuRef.current.to,
      });
      setSlashMenu(null);
    },
    [editor],
  );

  const syncSlashMenu = useCallback(
    (activeEditor: Editor) => {
      const { state, view } = activeEditor;
      if (!state.selection.empty) {
        setSlashMenu(null);
        return;
      }

      const { $from } = state.selection;
      if ($from.parent.type.name === "codeBlock") {
        setSlashMenu(null);
        return;
      }

      const textBeforeCursor = state.doc.textBetween(
        $from.start(),
        $from.pos,
        "\n",
        "\0",
      );
      const match = /(?:^|\s)\/([^\s/]*)$/.exec(textBeforeCursor);
      if (!match) {
        setSlashMenu(null);
        return;
      }

      const query = match[1] || "";
      const from = $from.pos - query.length - 1;
      const to = $from.pos;
      const coords = getOverlayPosition(view, $from.pos);

      setSlashMenu((current) => {
        const isSameQuery =
          current?.from === from &&
          current?.to === to &&
          current?.query === query;
        return {
          from,
          to,
          query,
          top: coords.top - 2,
          left: coords.left,
          selectedIndex: isSameQuery ? current.selectedIndex : 0,
        };
      });
    },
    [getOverlayPosition],
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (lastEditorRef.current !== editor) {
      hasHydratedRef.current = false;
      lastEditorRef.current = editor;
    }

    const isTaskChanged = activeTaskIdRef.current !== taskId;
    if (isTaskChanged) {
      activeTaskIdRef.current = taskId;
      hasHydratedRef.current = false;
      latestSyncedMarkdownRef.current = "";
    }

    // Text that failed to save, or is still waiting to, wins over the stored
    // copy, so a refetch or a return to this task can't wipe it.
    const editKey = taskEditKey("description", taskId);
    const unsaved = unsavedTaskEdit(editKey);
    const stored = task?.description || "";
    const incomingMarkdown = formatMarkdown(unsaved ?? stored);
    // The next edit starts from the stored text the editor shows.
    if (task && unsaved === undefined) setStoredText(editKey, stored);
    if (!hasHydratedRef.current) {
      isSyncingExternalContentRef.current = true;
      latestSyncedMarkdownRef.current = incomingMarkdown;
      setContentWithoutUndoStep(editor, incomingMarkdown);
      if (isTaskChanged) {
        resetUndoHistory(editor);
      }
      hasHydratedRef.current = true;
      requestAnimationFrame(() => {
        isSyncingExternalContentRef.current = false;
      });
      return;
    }

    if (incomingMarkdown === latestSyncedMarkdownRef.current) return;

    if (editor.view.composing) return;
    // Someone else's text also lands under a resting cursor: writing on in the
    // old one would only end in a conflict.
    const { from, to } = editor.state.selection;
    isSyncingExternalContentRef.current = true;
    latestSyncedMarkdownRef.current = incomingMarkdown;
    setContentWithoutUndoStep(editor, incomingMarkdown);
    if (editor.isFocused) {
      const end = editor.state.doc.content.size;
      editor.commands.setTextSelection({
        from: Math.min(from, end),
        to: Math.min(to, end),
      });
    }
    requestAnimationFrame(() => {
      isSyncingExternalContentRef.current = false;
    });
  }, [editor, taskId, task, task?.description]);

  const showText = useCallback(
    (shownTaskId: string, markdown: string) => {
      if (!editor || editor.isDestroyed || taskIdRef.current !== shownTaskId) {
        return;
      }
      latestSyncedMarkdownRef.current = formatMarkdown(markdown);
      setContentWithoutUndoStep(editor, latestSyncedMarkdownRef.current);
    },
    [editor],
  );

  const resolveConflict = (keep: "mine" | "theirs") => {
    // Undo may come when another task is open here.
    const conflictTask = taskRef.current;
    const texts = resolveTaskEdit(taskEditKey("description", taskId), keep);
    if (!texts || keep === "mine") return;
    showText(taskId, texts.theirs);
    toast.info(t("tasks:detail.conflict.putAside"), {
      persistent: true,
      action: {
        label: t("common:actions.undo"),
        onClick: () => {
          showText(taskId, texts.mine);
          scheduleDescriptionSave(texts.mine, conflictTask);
        },
      },
    });
  };

  useEffect(() => {
    if (!editor) return;

    syncSlashMenu(editor);
    const onSelection = () => syncSlashMenu(editor);
    const onUpdate = () => syncSlashMenu(editor);

    editor.on("selectionUpdate", onSelection);
    editor.on("update", onUpdate);

    return () => {
      editor.off("selectionUpdate", onSelection);
      editor.off("update", onUpdate);
    };
  }, [editor, syncSlashMenu]);

  const submitEmbedComposer = useCallback(
    (mode: "embed" | "link") => {
      if (!canEditRef.current || !editor || !embedComposer) return;
      const url = normalizeUrl(embedComposer.url);
      if (!url) {
        setEmbedComposerError(t("tasks:detail.editor.embed.errors.invalidUrl"));
        return;
      }

      const chain = editor.chain().focus();
      if (embedComposer.mode === "choice" && mode === "link") {
        setEmbedComposer(null);
        setEmbedComposerError("");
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
          setEmbedComposerError(
            t("tasks:detail.editor.embed.errors.onlyYoutube"),
          );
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
      setEmbedComposerError("");
    },
    [editor, embedComposer, t],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (embedComposer) {
        event.stopPropagation();
        event.stopImmediatePropagation();

        if (embedComposer.mode === "choice") {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            return;
          }
        }

        if (event.key === "Tab") {
          event.preventDefault();
          submitEmbedComposer("embed");
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          submitEmbedComposer(
            embedComposer.mode === "choice" ? "embed" : "link",
          );
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setEmbedComposer(null);
          setEmbedComposerError("");
        }
        return;
      }

      const current = slashMenuRef.current;
      if (!editor || !current || !editor.isFocused) return;

      const commands = filteredSlashCommandsRef.current;
      if (event.key === "Escape") {
        event.preventDefault();
        setSlashMenu(null);
        return;
      }

      if (!commands.length) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashMenu((value) =>
          value
            ? {
                ...value,
                selectedIndex: (value.selectedIndex + 1) % commands.length,
              }
            : value,
        );
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashMenu((value) =>
          value
            ? {
                ...value,
                selectedIndex:
                  (value.selectedIndex - 1 + commands.length) % commands.length,
              }
            : value,
        );
        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const command = commands[current.selectedIndex] || commands[0];
        if (!command) return;
        runSlashCommand(command);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [editor, embedComposer, runSlashCommand, submitEmbedComposer]);

  useEffect(() => {
    if (!slashMenu) return;
    if (filteredSlashCommands.length === 0) return;
    if (slashMenu.selectedIndex < filteredSlashCommands.length) return;
    setSlashMenu((value) => (value ? { ...value, selectedIndex: 0 } : value));
  }, [filteredSlashCommands, slashMenu]);

  const setCodeLanguage = (language: string | null) => {
    if (!canEdit || !editor || !hoveredCodeBlock) return;
    const { nodePos } = hoveredCodeBlock;
    const resolvedLanguage = language || "auto";

    if (resolvedLanguage === "auto") {
      editor
        .chain()
        .focus()
        .setNodeSelection(nodePos)
        .updateAttributes("codeBlock", { language: "" })
        .run();
      setHoveredCodeBlock((current) =>
        current ? { ...current, language: "auto" } : current,
      );
      return;
    }

    editor
      .chain()
      .focus()
      .setNodeSelection(nodePos)
      .updateAttributes("codeBlock", { language: resolvedLanguage })
      .run();
    setHoveredCodeBlock((current) =>
      current ? { ...current, language: resolvedLanguage } : current,
    );
  };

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
    (codeBlockElement: HTMLElement | null) => {
      if (!editor || !codeBlockElement) {
        if (!isCodeLanguageMenuOpen) {
          hoveredCodeBlockElementRef.current = null;
          setHoveredCodeBlock(null);
        }
        return;
      }

      const domPos = editor.view.posAtDOM(codeBlockElement, 0);
      const nodeData = resolveCodeBlockNodeData(domPos);
      if (!nodeData) return;

      const rect = codeBlockElement.getBoundingClientRect();
      const shellRect = editorShellRef.current?.getBoundingClientRect();
      hoveredCodeBlockElementRef.current = codeBlockElement;
      setHoveredCodeBlock((current) => {
        if (current?.nodePos !== nodeData.nodePos) {
          setIsCodeCopied(false);
        }

        return {
          language: nodeData.language,
          nodePos: nodeData.nodePos,
          top: shellRect ? rect.top - shellRect.top + 8 : rect.top + 8,
          left: shellRect ? rect.right - shellRect.left - 10 : rect.right - 10,
        };
      });
    },
    [editor, isCodeLanguageMenuOpen, resolveCodeBlockNodeData],
  );

  const activeCodeLanguageLabel =
    codeLanguages.find(
      (language) => language.value === hoveredCodeBlock?.language,
    )?.label || t("tasks:detail.editor.autoDetect");

  useEffect(() => {
    return () => {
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

  useEffect(() => {
    if (!hoveredCodeBlockElementRef.current || !hoveredCodeBlock) return;
    const syncPosition = () => {
      updateHoveredCodeBlockFromElement(hoveredCodeBlockElementRef.current);
    };

    window.addEventListener("scroll", syncPosition, true);
    window.addEventListener("resize", syncPosition);
    return () => {
      window.removeEventListener("scroll", syncPosition, true);
      window.removeEventListener("resize", syncPosition);
    };
  }, [hoveredCodeBlock, updateHoveredCodeBlockFromElement]);

  const handleEditorMouseMove = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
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

      updateHoveredCodeBlockFromElement(hovered);
    },
    [isCodeLanguageMenuOpen, updateHoveredCodeBlockFromElement],
  );

  const handleEditorMouseLeave = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const relatedTarget = event.relatedTarget;
      if (isInCodeBlockLanguagePicker(relatedTarget)) return;
      if (isCodeLanguageMenuOpen) return;
      hoveredCodeBlockElementRef.current = null;
      setHoveredCodeBlock(null);
    },
    [isCodeLanguageMenuOpen],
  );

  return (
    <>
      {conflict && (
        <DescriptionConflict
          conflict={conflict}
          myText={() =>
            unsavedTaskEdit(taskEditKey("description", taskId)) ?? ""
          }
          onResolve={resolveConflict}
        />
      )}
      <section
        ref={editorShellRef}
        aria-label={t("tasks:detail.editor.ariaLabel")}
        className={cn(
          "margaya-tiptap-shell group",
          isDragActive && "is-drag-active",
        )}
        onDragEnter={handleShellDragEnter}
        onDragOver={handleShellDragOver}
        onDragLeave={handleShellDragLeave}
        onDrop={handleShellDrop}
      >
        <input
          ref={imageInputRef}
          type="file"
          multiple
          className="sr-only"
          // The attach button and the File command are the way in.
          tabIndex={-1}
          aria-hidden
          data-testid="task-description-file-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Picking the same file again must fire change again.
            event.target.value = "";
            if (files.length === 0) return;

            const pendingInsert = pendingImageInsertRef.current;
            pendingImageInsertRef.current = null;
            if (!pendingInsert || pendingInsert.taskId !== taskIdRef.current) {
              return;
            }

            void handleAssetFileUploads(
              files,
              pendingInsert.editor,
              pendingInsert.range,
            );
          }}
        />
        {editor && hoveredCodeBlock && (
          <div
            className="margaya-codeblock-language"
            style={{
              top: hoveredCodeBlock.top,
              left: hoveredCodeBlock.left,
              position: "absolute",
            }}
          >
            <button
              type="button"
              className="margaya-codeblock-language-trigger margaya-codeblock-copy-trigger"
              aria-label={
                isCodeCopied
                  ? t("tasks:detail.editor.copied")
                  : t("tasks:detail.editor.copyCode")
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
                  ? t("tasks:detail.editor.copied")
                  : t("tasks:detail.editor.copy")}
              </span>
            </button>
            {canEdit && (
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
                      {t("tasks:detail.editor.autoDetect")}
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

        {editor && canEdit && (
          <BubbleMenu
            editor={editor}
            className="margaya-tiptap-bubble"
            shouldShow={({ editor: activeEditor, from, to }) => {
              if (activeEditor.isActive("embedBlock")) return false;
              if (activeEditor.isActive("image")) return false;
              if (activeEditor.isEmpty) return false;
              return from !== to;
            }}
          >
            {aiEnabled && (
              <>
                <EditorAiBubbleButton editor={editor} ai={ai} />
                <span className="margaya-tiptap-bubble-separator" />
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
                editor.isActive("heading", { level: 2 }) &&
                  "bg-accent text-accent-foreground",
              )}
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 2 }).run()
              }
            >
              <Heading2 className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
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
                "margaya-tiptap-bubble-btn",
                editor.isActive("taskList") &&
                  "bg-accent text-accent-foreground",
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
                "margaya-tiptap-bubble-btn",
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
                "margaya-tiptap-bubble-btn",
                editor.isActive("blockquote") &&
                  "bg-accent text-accent-foreground",
              )}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
            >
              <Quote className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
                editor.isActive("codeBlock") &&
                  "bg-accent text-accent-foreground",
              )}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            >
              <Braces className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="margaya-tiptap-bubble-btn"
              onClick={() =>
                editor.chain().focus().insertTable({ cols: 3, rows: 3 }).run()
              }
            >
              <Table2 className="size-3.5" />
            </Button>
            <span className="margaya-tiptap-bubble-separator" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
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
                "margaya-tiptap-bubble-btn",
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
                "margaya-tiptap-bubble-btn",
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
                "margaya-tiptap-bubble-btn",
                editor.isActive("strike") && "bg-accent text-accent-foreground",
              )}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <Strikethrough className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
                editor.isActive("code") && "bg-accent text-accent-foreground",
              )}
              onClick={() => editor.chain().focus().toggleCode().run()}
            >
              <Code className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "margaya-tiptap-bubble-btn",
                editor.isActive("link") && "bg-accent text-accent-foreground",
              )}
              onClick={() => setLink()}
            >
              <Link2 className="size-3.5" />
            </Button>
          </BubbleMenu>
        )}

        {editor && canEdit && <TableHandles editor={editor} />}

        {editor && canEdit && (
          <BubbleMenu
            editor={editor}
            pluginKey="margaya-table-bubble"
            className="margaya-tiptap-bubble"
            shouldShow={({ editor: activeEditor, from, to }) =>
              activeEditor.isActive("table") && from === to
            }
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="margaya-tiptap-bubble-btn"
              title={t("tasks:editor.table.addColumnBefore", {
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
              className="margaya-tiptap-bubble-btn"
              title={t("tasks:editor.table.addColumnAfter", {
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
              className={cn("margaya-tiptap-bubble-btn", "text-destructive")}
              title={t("tasks:editor.table.deleteColumn", {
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
              className="margaya-tiptap-bubble-btn"
              title={t("tasks:editor.table.addRowBefore", {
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
              className="margaya-tiptap-bubble-btn"
              title={t("tasks:editor.table.addRowAfter", {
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
              className={cn("margaya-tiptap-bubble-btn", "text-destructive")}
              title={t("tasks:editor.table.deleteRow", {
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
              className={cn("margaya-tiptap-bubble-btn", "text-destructive")}
              title={t("tasks:editor.table.deleteTable", {
                defaultValue: "Delete table",
              })}
              onClick={() => editor.chain().focus().deleteTable().run()}
            >
              <Grid2x2X className="size-3.5" />
            </Button>
          </BubbleMenu>
        )}

        {editor && canEdit && slashMenu && (
          <div
            className="margaya-tiptap-slash-menu"
            style={{
              top: slashMenu.top,
              left: slashMenu.left,
              position: "absolute",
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
                            runSlashCommand(command);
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
                {t("tasks:detail.editor.slash.empty")}
              </div>
            )}
          </div>
        )}

        {editor && canEdit && embedComposer && (
          <div
            className="margaya-embed-composer"
            style={{
              top: embedComposer.top,
              left: embedComposer.left,
              position: "absolute",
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
                  <span>
                    {t("tasks:detail.editor.embed.choice.embedVideo")}
                  </span>
                  <span className="margaya-embed-choice-hint">Tab</span>
                </button>
                <button
                  type="button"
                  className="margaya-embed-choice-item"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setEmbedComposer(null);
                    setEmbedComposerError("");
                  }}
                >
                  <span>
                    {t("tasks:detail.editor.embed.choice.keepAsLink")}
                  </span>
                  <span className="margaya-embed-choice-hint">Esc</span>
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
                      current
                        ? { ...current, url: event.target.value }
                        : current,
                    );
                    if (embedComposerError) setEmbedComposerError("");
                  }}
                  placeholder={t("tasks:detail.editor.embed.inputPlaceholder")}
                  autoFocus
                />
                <div className="margaya-embed-composer-actions">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => submitEmbedComposer("link")}
                  >
                    {t("tasks:detail.editor.embed.asLink")}
                  </Button>
                  <Button type="submit" size="xs">
                    {t("tasks:detail.editor.embed.submit")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setEmbedComposer(null);
                      setEmbedComposerError("");
                    }}
                  >
                    {t("common:actions.cancel")}
                  </Button>
                </div>
                {embedComposerError && (
                  <p className="margaya-embed-composer-error">
                    {embedComposerError}
                  </p>
                )}
              </form>
            )}
          </div>
        )}

        {editor && aiEnabled && (
          <EditorAiPreview editor={editor} ai={ai} shellRef={editorShellRef} />
        )}
        <EditorContent
          editor={editor}
          className="margaya-tiptap-content"
          onMouseMove={handleEditorMouseMove}
          onMouseLeave={handleEditorMouseLeave}
        />
        {canEdit && (
          <button
            type="button"
            className="margaya-editor-quick-attach"
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => openImagePicker(editor)}
            aria-label={t("tasks:detail.editor.attachFile")}
            title={t("tasks:detail.editor.attachFile")}
          >
            <Paperclip className="size-3.5" />
          </button>
        )}
        {canEdit && isDragActive && (
          <div className="margaya-editor-drop-indicator">
            <span>{t("tasks:detail.editor.dropToUpload")}</span>
          </div>
        )}
        {imagePreview.dialog}
        {linkDialog}
      </section>
    </>
  );
}
