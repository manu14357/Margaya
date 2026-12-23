import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "@/components/public-project/markdown-renderer";
import { QualitySection } from "../quality-ui";

export type PlanParameter = { name: string; value: string };

/**
 * A plan's instructions for the inspector (Markdown) and its parameters,
 * as the plan page and the lot page show them. Nothing when both are empty.
 */
export function PlanGuide({
  id,
  text,
  parameters,
}: {
  id: string;
  text: string | null;
  parameters: readonly PlanParameter[];
}) {
  const { t } = useTranslation();
  if (!text?.trim() && parameters.length === 0) return null;
  return (
    <>
      {text?.trim() && (
        <QualitySection
          id={`${id}-instructions`}
          title={t("quality:plans.guide.instructions")}
        >
          <div className="min-w-0 rounded-md border border-border bg-card px-3 py-2 text-sm">
            <MarkdownRenderer content={text} />
          </div>
        </QualitySection>
      )}
      {parameters.length > 0 && (
        <QualitySection
          id={`${id}-parameters`}
          title={t("quality:plans.guide.parameters")}
        >
          <dl className="divide-y divide-border rounded-md border border-border bg-card text-sm">
            {parameters.map((row) => (
              <div
                key={row.name}
                className="grid gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
              >
                <dt className="break-words text-muted-foreground">
                  {row.name}
                </dt>
                <dd className="break-words">{row.value || "–"}</dd>
              </div>
            ))}
          </dl>
        </QualitySection>
      )}
    </>
  );
}

/** Trims the rows and drops the empty ones; the problem's key, if any. */
export function cleanParameters(rows: readonly PlanParameter[]): {
  rows: PlanParameter[];
  problem: string | null;
} {
  const kept = rows
    .map((row) => ({ name: row.name.trim(), value: row.value.trim() }))
    .filter((row) => row.name || row.value);
  if (kept.some((row) => !row.name)) {
    return { rows: kept, problem: "quality:plans.problems.parameterName" };
  }
  const names = new Set(kept.map((row) => row.name.toLowerCase()));
  if (names.size !== kept.length) {
    return { rows: kept, problem: "quality:plans.problems.parameterNames" };
  }
  return { rows: kept, problem: null };
}
