import { WORKSPACE_KINDS, type WorkspaceKind } from "@margaya/apps";
import { Factory, FolderKanban, type LucideIcon, Shapes } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";

export const WORKSPACE_KIND_META: Record<
  WorkspaceKind,
  { icon: LucideIcon; titleKey: string; descriptionKey: string; tone: string }
> = {
  projects: {
    icon: FolderKanban,
    titleKey: "workspaceKind:kinds.projects.title",
    descriptionKey: "workspaceKind:kinds.projects.description",
    tone: "var(--area-projects)",
  },
  manufacturing: {
    icon: Factory,
    titleKey: "workspaceKind:kinds.manufacturing.title",
    descriptionKey: "workspaceKind:kinds.manufacturing.description",
    tone: "var(--area-quality)",
  },
  both: {
    icon: Shapes,
    titleKey: "workspaceKind:kinds.both.title",
    descriptionKey: "workspaceKind:kinds.both.description",
    tone: "var(--area-pages)",
  },
};

/**
 * "What is this workspace for?": Projects, Manufacturing or Both, one line
 * each. Native radios, so arrow keys and screen readers work as everywhere.
 * The type picks the starting apps and the home screen; it can change later
 * in Settings → General.
 */
export function WorkspaceKindCards({
  value,
  onChange,
  disabled,
  hideLegend = false,
}: {
  value: WorkspaceKind;
  onChange: (kind: WorkspaceKind) => void;
  disabled?: boolean;
  /** When the surrounding screen already asks the question. */
  hideLegend?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-hint`}>
      <legend
        className={
          hideLegend ? "sr-only" : "mb-2 font-medium text-foreground text-sm"
        }
      >
        {t("workspaceKind:legend")}
      </legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {WORKSPACE_KINDS.map((kind) => {
          const meta = WORKSPACE_KIND_META[kind];
          const Icon = meta.icon;
          const checked = value === kind;
          return (
            <label
              key={kind}
              data-kind={kind}
              className={cn(
                "group relative flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 text-start outline-none transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring sm:flex-col sm:gap-2",
                checked
                  ? "border-primary bg-primary/5"
                  : "border-border hover:bg-accent/50",
                disabled && "cursor-not-allowed opacity-64",
              )}
              style={{ "--kind-tone": meta.tone } as React.CSSProperties}
            >
              <input
                type="radio"
                name={`${id}-kind`}
                value={kind}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(kind)}
                className="sr-only"
              />
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--kind-tone)_14%,transparent)] text-(--kind-tone)"
              >
                <Icon className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block font-medium text-foreground text-sm">
                  {t(meta.titleKey)}
                </span>
                <span className="block text-muted-foreground text-xs leading-4.5">
                  {t(meta.descriptionKey)}
                </span>
              </span>
              <span
                aria-hidden
                className={cn(
                  "absolute end-2.5 top-2.5 size-3.5 rounded-full border transition-colors",
                  checked
                    ? "border-primary bg-primary shadow-[inset_0_0_0_2px_var(--card)]"
                    : "border-input",
                )}
              />
            </label>
          );
        })}
      </div>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {t("workspaceKind:hint")}
      </p>
    </fieldset>
  );
}

export default WorkspaceKindCards;
