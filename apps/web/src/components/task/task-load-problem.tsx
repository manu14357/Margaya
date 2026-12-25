import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ErrorDisplay } from "@/components/ui/error-display";
import { HttpError } from "@/lib/http-error";

/** The server answered that there is no such task, or not for this person. */
export function isTaskGone(error: unknown): boolean {
  return (
    error instanceof HttpError && (error.status === 404 || error.status === 403)
  );
}

type TaskLoadProblemProps = {
  error: unknown;
  onRetry: () => void;
  /** Says more than the general "does not exist" line. */
  description?: string;
  /** The way back from a task that is gone. */
  backLabel: string;
  onBack: () => void;
};

/**
 * In place of a task that did not load. "Not found" is only said when the
 * server said so; a lost connection offers a retry instead.
 */
export function TaskLoadProblem({
  error,
  onRetry,
  description,
  backLabel,
  onBack,
}: TaskLoadProblemProps) {
  const { t } = useTranslation();
  if (error && !isTaskGone(error)) {
    return (
      <div className="p-4">
        <ErrorDisplay error={error} onRetry={onRetry} />
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-4 py-12 text-center">
      <h1 className="font-bold text-2xl">{t("tasks:common.taskNotFound")}</h1>
      <p className="max-w-md text-muted-foreground">
        {description ?? t("tasks:common.taskNotFoundDescription")}
      </p>
      <Button variant="outline" onClick={onBack}>
        {backLabel}
      </Button>
    </div>
  );
}
