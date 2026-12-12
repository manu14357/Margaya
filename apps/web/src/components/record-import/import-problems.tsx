import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

export type ImportProblem = {
  /** The row in the file; 0 is the file as a whole. */
  row: number;
  column: string | null;
  code: string;
  values: Record<string, string | number | boolean | null>;
  /** English, for a code this page doesn't know yet. */
  message: string;
};

/** What is wrong, in the reader's language, by the problem's code. */
export function useImportProblemText() {
  const { t } = useTranslation();
  return (problem: Pick<ImportProblem, "code" | "values" | "message">) =>
    t(`setupChecklist:import.reasons.${problem.code}`, {
      ...problem.values,
      defaultValue: problem.message,
    });
}

/** The problems a check found, by row and column. */
export function ImportProblems({
  problems,
  describe,
}: {
  problems: ImportProblem[];
  /** Words for codes that are not the import's own; null when unknown. */
  describe?: (problem: ImportProblem) => string | null;
}) {
  const { t } = useTranslation();
  const text = useImportProblemText();
  return (
    <ul className="max-h-48 space-y-1 overflow-y-auto">
      {problems.map((problem, index) => {
        const message = describe?.(problem) ?? text(problem);
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list per report; a row can repeat a problem
            key={index}
            className="flex items-start gap-2 text-xs"
          >
            <CircleAlert
              aria-hidden
              className="mt-0.5 size-3.5 shrink-0 text-destructive"
            />
            <span className="min-w-0 break-words">
              {problem.row === 0
                ? message
                : problem.column
                  ? t("setupChecklist:import.cell", {
                      row: problem.row,
                      column: problem.column,
                      message,
                    })
                  : t("setupChecklist:import.row", {
                      row: problem.row,
                      message,
                    })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
