import { ArrowLeft, CircleCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

// Shared pieces of the first-run steps.

export function StepFooter({
  onBack,
  children,
}: {
  onBack?: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-2 pt-2">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          onClick={onBack}
          aria-label={t("auth:onboarding.back")}
          className="min-h-11 shrink-0 sm:min-h-0"
        >
          <ArrowLeft className="size-4" />
          <span className="hidden sm:inline">{t("auth:onboarding.back")}</span>
        </Button>
      ) : (
        <span />
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}

/** What an earlier step already created, shown when the user goes back. */
export function CreatedSummary({
  label,
  name,
}: {
  label: string;
  name: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 font-heading text-sm font-semibold text-foreground"
      >
        {name.trim().charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <CircleCheck className="size-3.5 text-success-foreground" />
          {label}
        </p>
      </div>
    </div>
  );
}
