import { useTranslation } from "react-i18next";

/**
 * Under an answer that has no end (`cutOff` of useAiTextStream): it ran out
 * of room, or its connection dropped. Said before anyone uses it.
 */
export function AiIncompleteNote({ show }: { show: boolean }) {
  const { t } = useTranslation();
  if (!show) return null;
  return (
    <p role="alert" className="mt-2 text-warning-foreground text-xs">
      {t("ai:writing.preview.incomplete")}
    </p>
  );
}
