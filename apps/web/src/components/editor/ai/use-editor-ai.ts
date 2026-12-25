import type { Editor, EditorEvents } from "@tiptap/core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AiUiLocale,
  type EditorAiAction,
  type EditorAiTargetKind,
  type EditorAiTone,
  type EditorAssistRequest,
  streamEditorAssist,
} from "@/fetchers/ai/writing";
import { useAiTextStream } from "@/hooks/use-ai-text-stream";
import {
  type EditorAiRange,
  insertBlockAt,
  insertSuggestionBelow,
  mapRange,
  rangeMarkdown,
  replaceWithSuggestion,
} from "./editor-ai-apply";
import { useAiLocale } from "./use-ai-locale";

export type EditorAiTarget = {
  kind: Exclude<EditorAiTargetKind, "new_task">;
  id: string;
};

export const EDITOR_AI_TONES = [
  "default",
  "professional",
  "casual",
  "friendly",
  "confident",
] as const satisfies readonly EditorAiTone[];

/** The tones "Change tone" offers (all but keeping the passage's own). */
export const CHANGE_TONES = EDITOR_AI_TONES.filter(
  (tone) => tone !== "default",
);

/** Actions a tone preset applies to; the others ignore it. */
export const TONED_ACTIONS: ReadonlySet<EditorAiAction> = new Set([
  "improve",
  "shorter",
  "longer",
  "custom",
  "tone",
  "continue",
  "write",
]);

/**
 * Actions that write something new rather than edit the passage: their
 * suggestion goes below it by default instead of replacing it.
 */
export const GENERATIVE_AI_ACTIONS: ReadonlySet<EditorAiAction> = new Set([
  "continue",
  "explain",
  "outline",
  "todo",
  "table",
  "brainstorm",
  "write",
]);

/** The most passage text one request carries (the API's cap). */
export const MAX_AI_PASSAGE_CHARS = 20_000;

const TONE_STORAGE_KEY = "margaya:editor-ai-tone";

function storedTone(): EditorAiTone {
  try {
    const value = window.localStorage.getItem(TONE_STORAGE_KEY);
    return (EDITOR_AI_TONES as readonly string[]).includes(value ?? "")
      ? (value as EditorAiTone)
      : "default";
  } catch {
    return "default";
  }
}

/** The person's tone preset, remembered in this browser. */
export function useEditorAiTone() {
  const [tone, setToneState] = useState<EditorAiTone>(storedTone);
  const setTone = useCallback((next: EditorAiTone) => {
    setToneState(next);
    try {
      window.localStorage.setItem(TONE_STORAGE_KEY, next);
    } catch {
      // Private mode: the preset lasts for this page only.
    }
  }, []);
  return [tone, setTone] as const;
}

/** The request body's tone, when the action takes one. */
export function toneFor(
  action: EditorAiAction,
  tone: EditorAiTone | undefined,
): EditorAiTone | undefined {
  return tone && tone !== "default" && TONED_ACTIONS.has(action)
    ? tone
    : undefined;
}

export type EditorAiRequest = {
  action: EditorAiAction;
  language?: AiUiLocale;
  instruction?: string;
  /** Defaults to the person's tone preset ("tone" needs its own). */
  tone?: EditorAiTone;
};

/** An action that waits for the person's input before it runs. */
export type EditorAiPending = "custom" | "write" | "translate" | "tone";

/** What an action still needs from the person, if anything. */
export function pendingInput(request: EditorAiRequest): EditorAiPending | null {
  switch (request.action) {
    case "custom":
    case "write":
      return request.instruction?.trim() ? null : request.action;
    case "translate":
      return request.language ? null : "translate";
    case "tone":
      return request.tone && request.tone !== "default" ? null : "tone";
    default:
      return null;
  }
}

/** What an action reads, and where its suggestion goes. */
export type EditorAiSource = {
  /** The passage; collapsed for a point such as the cursor. */
  range: EditorAiRange;
  /** The passage (or, for a point, its context) as Markdown. */
  text: string;
};

export type EditorAiSession = {
  request: EditorAiRequest | null;
  /** While `request` is null: the input asked for before anything runs. */
  pending: EditorAiPending | null;
  /** The passage the suggestion is for, kept in step with edits. */
  range: EditorAiRange;
  text: string;
  /** The suggestion goes at a point (the cursor), not over a passage. */
  collapsed: boolean;
  /** False once co-editors removed the passage: only inserting remains. */
  rangeIntact: boolean;
};

/** The caller's UI language, when it is one the API answers in. */
export { useAiLocale };

/**
 * Editor block AI: run an action on a selection, a block, the cursor or the
 * page, stream the suggestion into a preview, then replace, insert (below)
 * or discard. Nothing
 * reaches the document until the person picks Replace or Insert below.
 */
export function useEditorAi({
  editor,
  workspaceId,
  target,
  onApplied,
}: {
  editor: Editor | null;
  workspaceId: string;
  target: EditorAiTarget | null;
  /** AI text reached the document (the host labels its next save). */
  onApplied?: () => void;
}) {
  const locale = useAiLocale();
  const stream = useAiTextStream();
  const [tone, setTone] = useEditorAiTone();
  const toneRef = useRef(tone);
  toneRef.current = tone;
  const [session, setSession] = useState<EditorAiSession | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const onAppliedRef = useRef(onApplied);
  onAppliedRef.current = onApplied;

  const active = session !== null;

  // Follow the passage through local and remote edits.
  useEffect(() => {
    if (!editor || !active) return;
    const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
      if (!transaction.docChanged) return;
      setSession((current) => {
        if (!current) return current;
        const range = mapRange(current.range, transaction);
        return {
          ...current,
          range,
          rangeIntact:
            current.collapsed || (current.rangeIntact && range.to > range.from),
        };
      });
    };
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor, active]);

  const run = useCallback(
    (request: EditorAiRequest, range: EditorAiRange, text: string) => {
      if (!target) return;
      setSession({
        request,
        pending: null,
        range,
        text,
        collapsed: range.to <= range.from,
        rangeIntact: true,
      });
      if (text.length > MAX_AI_PASSAGE_CHARS) {
        stream.fail("ai:writing.preview.tooLong");
        return;
      }
      const requestTone = toneFor(
        request.action,
        request.tone ?? toneRef.current,
      );
      const body: EditorAssistRequest = {
        workspaceId,
        target,
        action: request.action,
        text,
        ...(request.language ? { language: request.language } : {}),
        ...(request.instruction ? { instruction: request.instruction } : {}),
        ...(requestTone ? { tone: requestTone } : {}),
        ...(locale ? { locale } : {}),
      };
      void stream.start((handlers) => streamEditorAssist(body, handlers));
    },
    [locale, stream.start, stream.fail, target, workspaceId],
  );

  /** The current selection (or `range`), if it holds any text. */
  const capture = useCallback(
    (range?: EditorAiRange) => {
      if (!editor || editor.isDestroyed) return null;
      const { from, to } = range ?? editor.state.selection;
      if (to <= from) return null;
      const text = rangeMarkdown(editor, { from, to });
      return text ? { range: { from, to }, text } : null;
    },
    [editor],
  );

  /**
   * Starts an action on an explicit source (the slash menu's cursor, block
   * or page). An action that still needs input (an instruction, a language
   * or a tone) opens the preview to ask for it first.
   */
  const start = useCallback(
    (request: EditorAiRequest, source: EditorAiSource) => {
      const pending = pendingInput(request);
      if (pending) {
        stream.reset();
        setSession({
          request: null,
          pending,
          range: source.range,
          text: source.text,
          collapsed: source.range.to <= source.range.from,
          rangeIntact: true,
        });
        return;
      }
      run(request, source.range, source.text);
    },
    [run, stream.reset],
  );

  /** Starts an action on the selection or the given range. */
  const begin = useCallback(
    (request: EditorAiRequest, range?: EditorAiRange) => {
      const captured = capture(range);
      if (captured) start(request, captured);
    },
    [capture, start],
  );

  /** Runs the waiting action with what the person picked or typed. */
  const complete = useCallback(
    (input: Omit<EditorAiRequest, "action">) => {
      const current = sessionRef.current;
      const action = current?.pending;
      if (!current || !action) return;
      const request: EditorAiRequest = { ...input, action };
      if (pendingInput(request)) return;
      run(request, current.range, current.text);
    },
    [run],
  );

  /** Runs the instruction typed into the preview (Ask AI). */
  const ask = useCallback(
    (instruction: string) => {
      const current = sessionRef.current;
      const trimmed = instruction.trim();
      if (!current || !trimmed) return;
      run(
        {
          action: current.pending === "write" ? "write" : "custom",
          instruction: trimmed,
        },
        current.range,
        current.text,
      );
    },
    [run],
  );

  const retry = useCallback(() => {
    const current = sessionRef.current;
    if (current?.request) run(current.request, current.range, current.text);
  }, [run]);

  /** Changes the tone preset and, for a toned suggestion, rewrites it. */
  const changeTone = useCallback(
    (next: EditorAiTone) => {
      setTone(next);
      const current = sessionRef.current;
      if (
        current?.request &&
        TONED_ACTIONS.has(current.request.action) &&
        !(current.request.action === "tone" && next === "default")
      ) {
        run({ ...current.request, tone: next }, current.range, current.text);
      }
    },
    [run, setTone],
  );

  const discard = useCallback(() => {
    stream.reset();
    setSession(null);
    editor?.commands.focus();
  }, [editor, stream.reset]);

  const apply = useCallback(
    (mode: "replace" | "below", markdown: string) => {
      const current = sessionRef.current;
      if (!editor || !current || !markdown.trim()) return false;
      // At a point, "replace" inserts there (taking over an empty line).
      const applied = current.collapsed
        ? mode === "replace"
          ? insertBlockAt(editor, current.range.from, markdown)
          : insertSuggestionBelow(editor, current.range, markdown)
        : mode === "replace" && current.rangeIntact
          ? replaceWithSuggestion(editor, current.range, markdown)
          : insertSuggestionBelow(editor, current.range, markdown);
      if (applied) {
        // Hosts save on a debounce, so the label is in place before the
        // save that carries this text.
        onAppliedRef.current?.();
        stream.reset();
        setSession(null);
      }
      return applied;
    },
    [editor, stream.reset],
  );

  return {
    workspaceId,
    session,
    tone,
    setTone,
    changeTone,
    meta: stream.meta,
    status: stream.status,
    suggestion: stream.text,
    setSuggestion: stream.setText,
    errorKey: stream.errorKey,
    cutOff: stream.cutOff,
    begin,
    start,
    complete,
    ask,
    retry,
    stop: stream.stop,
    discard,
    apply,
  };
}

export type EditorAi = ReturnType<typeof useEditorAi>;
