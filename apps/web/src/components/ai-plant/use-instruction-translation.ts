import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type InstructionTranslation,
  translateInstruction,
} from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import {
  type ContentTranslation,
  textFingerprint,
} from "@/hooks/queries/ai/use-content-translation";
import { shouldOfferTranslation } from "@/lib/ai/detect-language";

type Step = {
  id: string;
  title: string;
  content: string;
  checkLabel: string | null;
};
type TranslatedStep = InstructionTranslation["steps"][number];

/**
 * A work instruction in the reader's language, on request. The original stays
 * the one that counts: it is one press away, the options of a list keep their
 * own words because the answer is saved with them, and a step whose numbers
 * came out differently is shown as it was written, marked.
 */
export function useInstructionTranslation(
  workspaceId: string,
  instructionId: string,
  versionId: string | null | undefined,
  steps: readonly Step[],
) {
  const { i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language ?? "en-US";
  const { available } = useAiAvailability(null, "production");
  const [requested, setRequested] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const text = useMemo(
    () => steps.map((step) => `${step.title}\n${step.content}`).join("\n"),
    [steps],
  );
  const offer = useMemo(
    () =>
      available && Boolean(versionId) && shouldOfferTranslation(text, locale),
    [available, versionId, text, locale],
  );
  const enabled = offer && requested;
  const query = useQuery({
    queryKey: [
      "ai",
      "plant",
      workspaceId,
      "instruction-translation",
      versionId,
      locale,
      textFingerprint(text),
    ],
    queryFn: () =>
      translateInstruction(
        { workspaceId, instructionId, versionId: versionId ?? "" },
        locale,
      ),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60_000,
    retry: false,
  });
  const has = query.data?.status === "translated";
  const shown = has && !showOriginal;
  const byId = useMemo(
    () =>
      new Map<string, TranslatedStep>(
        shown ? query.data?.steps.map((step) => [step.id, step]) : [],
      ),
    [shown, query.data],
  );
  const toggle: ContentTranslation = {
    offer: offer && query.data?.status !== "same_language",
    isTranslating: enabled && query.isFetching,
    error: query.error,
    sourceLanguage: query.data?.sourceLanguage ?? null,
    locale,
    // The toggle only asks whether a translation is showing.
    text: shown ? "" : null,
    hasTranslation: has,
    translate: () => {
      setRequested(true);
      setShowOriginal(false);
      if (query.isError) void query.refetch();
    },
    showOriginal: () => setShowOriginal(true),
  };
  return {
    toggle,
    /** The step in the reader's language; unchanged when there is none. */
    read: <T extends Step>(step: T): { step: T; numbersDiffer: boolean } => {
      const translated = byId.get(step.id);
      if (!translated) return { step, numbersDiffer: false };
      if (translated.numbersChanged) return { step, numbersDiffer: true };
      const { title, content, checkLabel } = translated;
      return {
        step: { ...step, title, content, checkLabel },
        numbersDiffer: false,
      };
    },
  };
}
