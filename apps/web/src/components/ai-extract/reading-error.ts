import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { aiErrorCode, aiErrorKey } from "@/lib/ai/format";

/**
 * Why a document could not be read or used, in words: an AI refusal by its
 * code, the server's own sentence where it has one, else `fallback`.
 */
export function useReadingError() {
  const { t } = useTranslation();
  return (error: unknown, fallback: string): string => {
    if (error instanceof TypeError || aiErrorCode(error)) {
      return t(aiErrorKey(error));
    }
    const text = errorText(error, fallback);
    // A body for programs is no sentence.
    return text.trimStart().startsWith("{") ? fallback : text;
  };
}
