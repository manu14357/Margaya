import type { AppKey } from "@margaya/apps";
import { Sparkles, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Confidence } from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { aiErrorCode, aiErrorKey } from "@/lib/ai/format";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";

/** The small AI button; gone while AI is off for the app or the project. */
export function AskButton({
  app,
  projectId,
  label,
  onClick,
  className,
}: {
  app: AppKey;
  projectId?: string | null;
  label: string;
  onClick: () => void;
  className?: string;
}) {
  const { available } = useAiAvailability(projectId, app);
  if (!available) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      className={cn("w-fit", className)}
      onClick={onClick}
    >
      <Sparkles aria-hidden className="size-3 text-muted-foreground" />
      {label}
    </Button>
  );
}

/** A refusal the person can act on, else the AI message. */
export function AskProblem({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const own =
    error instanceof HttpError &&
    aiErrorCode(error) === null &&
    [400, 409, 422].includes(error.status) &&
    !error.message.startsWith("{")
      ? error.message
      : null;
  return (
    <p role="alert" className="text-destructive-foreground text-sm">
      {own ?? t(aiErrorKey(error))}
    </p>
  );
}

export function Working({ label }: { label: string }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 text-muted-foreground text-sm"
    >
      <Spinner className="size-3.5" />
      {label}
    </p>
  );
}

/** Only a weak proposal is marked: the rest needs no badge. */
export function Unsure({ confidence }: { confidence: Confidence }) {
  const { t } = useTranslation();
  if (confidence !== "low") return null;
  return <Badge variant="warning">{t("ai:plant.unsure")}</Badge>;
}

/** Something in a proposal that a person has to look at before using it. */
export function CheckThis({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-warning-foreground text-xs">
      <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

const BARE = /^[A-Z]+-?\d/;

/** What a proposal rests on, e.g. "Based on Operation 2 · NCR-00012". */
export function useBasis() {
  const { t } = useTranslation();
  const word = (id: string): string | null => {
    const [kind = "", ...rest] = id.split(":");
    const value = rest.join(":");
    switch (kind) {
      case "operation":
        return t("ai:plant.basis.operation", { number: value });
      case "photo":
        return t("ai:plant.basis.photo", { number: value });
      case "item":
        return t("ai:plant.basis.item", { number: value });
      case "materials":
        return t("ai:plant.basis.materials");
      case "text":
        return t("ai:plant.basis.text");
      case "description":
        return t("ai:plant.basis.description");
      case "comments":
        return t("ai:plant.basis.comments");
      case "affected":
        return t("ai:plant.basis.affected");
      case "actions":
        return t("ai:plant.basis.actions");
      case "failures":
        return t("ai:plant.basis.failures");
      case "work":
        return t("ai:plant.basis.work");
      case "ncr":
        return value || t("ai:plant.basis.ncr");
      default:
        // The record's own number: NCR-00012, MO-00004, DR-00001 …
        return BARE.test(value) ? value : null;
    }
  };
  return (ids: readonly (string | null)[]) =>
    [...new Set(ids.map((id) => id && word(id)))].filter(
      (text): text is string => Boolean(text),
    );
}

export function Basis({ ids }: { ids: readonly (string | null)[] }) {
  const { t } = useTranslation();
  const words = useBasis()(ids);
  if (words.length === 0) return null;
  return (
    <p className="text-muted-foreground text-xs">
      {t("ai:plant.basedOn", { sources: words.join(" · ") })}
    </p>
  );
}
