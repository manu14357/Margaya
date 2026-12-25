import type { AiStreamHandlers, AiStreamMeta } from "@margaya/libs";
import { useCallback, useEffect, useRef, useState } from "react";
import { AI_ERROR_CODES, type AiErrorCode, aiErrorKey } from "@/lib/ai/format";

export type AiTextStreamStatus = "idle" | "streaming" | "done" | "error";

type Runner = (
  handlers: AiStreamHandlers & { signal: AbortSignal },
) => Promise<string>;

/**
 * One AI answer streamed as text: start it, watch it grow, stop it, or start
 * again. A newer start (or unmount) cancels the one before, so late deltas of
 * an old answer never land in a new one.
 */
export function useAiTextStream() {
  const [status, setStatus] = useState<AiTextStreamStatus>("idle");
  const [text, setText] = useState("");
  const [errorKey, setErrorKey] = useState<string | null>(null);
  /** The answering provider and model, for feedback and labels. */
  const [meta, setMeta] = useState<AiStreamMeta | null>(null);
  /** The answer ran out of room or its connection dropped: no end. */
  const [cutOff, setCutOff] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus((current) => (current === "streaming" ? "done" : current));
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus("idle");
    setText("");
    setErrorKey(null);
    setMeta(null);
    setCutOff(false);
  }, []);

  /** Ends with an error that needed no request, such as a text too long. */
  const fail = useCallback(
    (key: string) => {
      reset();
      setErrorKey(key);
      setStatus("error");
    },
    [reset],
  );

  const start = useCallback(async (run: Runner) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus("streaming");
    setText("");
    setErrorKey(null);
    setMeta(null);
    setCutOff(false);
    const current = () => controllerRef.current === controller;
    let failed = false;
    let finished = false;
    let received = false;
    try {
      await run({
        signal: controller.signal,
        onMeta: (next) => {
          if (current()) setMeta(next);
        },
        onDelta: (delta) => {
          received ||= delta.trim() !== "";
          if (current()) setText((previous) => previous + delta);
        },
        onDone: (done) => {
          finished = true;
          if (current()) setCutOff(done.stop === "max_tokens");
        },
        onError: (error) => {
          if (!current()) return;
          failed = true;
          const code = (AI_ERROR_CODES as readonly string[]).includes(
            error.code,
          )
            ? (error.code as AiErrorCode)
            : null;
          setErrorKey(code ? `ai:errors.${code}` : "ai:errors.unknown");
          setStatus("error");
        },
      });
      if (!current() || failed) return;
      if (!finished && !received) {
        setErrorKey("ai:errors.AI_PROVIDER_ERROR");
        setStatus("error");
        return;
      }
      // A connection that ends without "done" left half an answer.
      if (!finished) setCutOff(true);
      setStatus("done");
    } catch (error) {
      if (!current() || controller.signal.aborted) return;
      setErrorKey(aiErrorKey(error));
      setStatus("error");
    } finally {
      if (current()) controllerRef.current = null;
    }
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  return {
    status,
    text,
    setText,
    errorKey,
    meta,
    cutOff,
    start,
    stop,
    reset,
    fail,
  };
}
