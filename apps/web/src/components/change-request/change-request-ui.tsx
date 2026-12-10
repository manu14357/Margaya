import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  ChangeRequestStage,
  ChangeType,
} from "@/fetchers/change-request/change-request";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";

// Shared pieces of the change request screens: stage and type labels, the
// stage chip and bar, and reading the API's coded errors.

export const STAGES: readonly ChangeRequestStage[] = [
  "draft",
  "in_review",
  "approved",
  "released",
  "cancelled",
];

/** The path a change request walks; cancelled is a side exit. */
const FLOW: readonly ChangeRequestStage[] = [
  "draft",
  "in_review",
  "approved",
  "released",
];

const STAGE_DOT: Record<ChangeRequestStage, string> = {
  draft: "bg-(--status-unstarted)",
  in_review: "bg-(--status-started)",
  approved: "bg-(--status-started)",
  released: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function useChangeRequestLabels() {
  const { t } = useTranslation();
  return {
    stage: {
      draft: t("changeRequests:stages.draft"),
      in_review: t("changeRequests:stages.in_review"),
      approved: t("changeRequests:stages.approved"),
      released: t("changeRequests:stages.released"),
      cancelled: t("changeRequests:stages.cancelled"),
    } satisfies Record<ChangeRequestStage, string>,
    changeType: {
      version: t("changeRequests:changeTypes.version"),
      revision: t("changeRequests:changeTypes.revision"),
      new_part: t("changeRequests:changeTypes.new_part"),
    } satisfies Record<ChangeType, string>,
    changeTypeHint: {
      version: t("changeRequests:changeTypes.versionHint"),
      revision: t("changeRequests:changeTypes.revisionHint"),
      new_part: t("changeRequests:changeTypes.new_partHint"),
    } satisfies Record<ChangeType, string>,
    supersession: {
      consume_first: t("changeRequests:cutover.modes.consume_first"),
      prefer_new: t("changeRequests:cutover.modes.prefer_new"),
      stock_only: t("changeRequests:cutover.modes.stock_only"),
      no_stock: t("changeRequests:cutover.modes.no_stock"),
    } as Record<string, string>,
  };
}

export type ChangeRequestLabels = ReturnType<typeof useChangeRequestLabels>;

export function StageChip({
  stage,
  className,
}: {
  stage: ChangeRequestStage;
  className?: string;
}) {
  const labels = useChangeRequestLabels();
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", className)}>
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STAGE_DOT[stage])}
      />
      {labels.stage[stage]}
    </Badge>
  );
}

/**
 * Draft → In review → Approved → Released, with the current step marked.
 * A cancelled change request shows the bar muted with its chip.
 */
export function StageBar({ stage }: { stage: ChangeRequestStage }) {
  const { t } = useTranslation();
  const labels = useChangeRequestLabels();
  const cancelled = stage === "cancelled";
  const current = FLOW.indexOf(stage);
  return (
    <ol
      aria-label={t("changeRequests:stageBar.label")}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 text-xs",
        cancelled && "opacity-60",
      )}
    >
      {FLOW.map((step, index) => {
        const done = !cancelled && current > index;
        const active = !cancelled && current === index;
        return (
          <li
            key={step}
            className="flex items-center gap-1"
            aria-current={active ? "step" : undefined}
          >
            {index > 0 && (
              <span aria-hidden className="h-px w-3 bg-border sm:w-5" />
            )}
            <span
              className={cn(
                "flex items-center gap-1 rounded-full border px-2 py-0.5",
                active &&
                  "border-primary bg-primary/8 font-medium text-foreground",
                done && "border-transparent text-foreground",
                !active && !done && "text-muted-foreground",
              )}
            >
              {done && <Check aria-hidden className="size-3" />}
              {labels.stage[step]}
            </span>
          </li>
        );
      })}
      {cancelled && (
        <li className="ms-1">
          <StageChip stage="cancelled" />
        </li>
      )}
    </ol>
  );
}

/** The item as people read it: "P-0042 rev B · Bracket". */
export function itemText(
  item: { number: string; revision: string; name: string } | null | undefined,
) {
  if (!item) return "";
  return `${item.number}${item.revision ? ` ${item.revision}` : ""} · ${item.name}`;
}

/** A release check's sentence in the reader's language, by its code. */
export function useReleaseProblemText() {
  const { t } = useTranslation();
  return (problem: PostingProblem): string => {
    const code = problem.code.startsWith("change_request.")
      ? problem.code.slice("change_request.".length)
      : null;
    if (!code) return problem.message;
    return t(`changeRequests:release.problems.${code}`, {
      ...(problem.values ?? {}),
      defaultValue: problem.message,
    });
  };
}

export type ApiProblem = { code: string | null; message: string };

/** The API's error: its JSON code and message, or the plain text. */
export function readApiError(caught: unknown): ApiProblem | null {
  if (!(caught instanceof HttpError) || caught.status >= 500) return null;
  try {
    const body = JSON.parse(caught.message) as {
      code?: unknown;
      message?: unknown;
    };
    if (body && typeof body === "object") {
      return {
        code: typeof body.code === "string" ? body.code : null,
        message: typeof body.message === "string" ? body.message : "",
      };
    }
  } catch {
    // Plain text answers (most 400 and 409 messages).
  }
  return { code: null, message: caught.message };
}

/** A sentence for a failed write: the API's words, or `fallback`. */
export function errorMessage(caught: unknown, fallback: string): string {
  const problem = readApiError(caught);
  return problem?.message || fallback;
}

/** A fresh key for one release attempt (a retry reuses it). */
export function newIdempotencyKey() {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `cr-release:${random}`;
}
