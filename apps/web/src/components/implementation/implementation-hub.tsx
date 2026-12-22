import type { AppKey } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { Check, ChevronRight, ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import {
  type IntroModule,
  introContent,
} from "@/components/module-help/module-intro-content";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ImplementationSection,
  ImplementationStep,
} from "@/fetchers/implementation/implementation";
import {
  useCheckImplementationStep,
  useImplementationHub,
} from "@/hooks/queries/implementation/use-implementation-hub";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";
import { StepPlanButton, StepPlanText } from "./step-plan";

const INTRO_MODULES = new Set<string>([
  "quality",
  "maintenance",
  "costing",
  "items",
  "inventory",
  "purchasing",
  "lots",
  "production",
  "scheduling",
  "sales",
  "service",
  "people",
] satisfies IntroModule[]);

type ManualKey = "reviewRoles" | "trainPeople" | "goLive";

/** Where a step is done: a page, the Customize sidebar dialog, or nowhere. */
type StepTarget =
  | { kind: "link"; to: string; search?: Record<string, string> }
  | { kind: "customize" }
  | null;

type StepView = { label: string; target: StepTarget };

const SETTINGS = "/dashboard/settings/workspace";

function coreStep(
  t: TFunction,
  workspaceId: string,
  key: string,
): StepView | null {
  const projects = `/dashboard/workspace/${workspaceId}/projects`;
  switch (key) {
    case "companyProfile":
      return {
        label: t("settings:implementation.steps.companyProfile"),
        target: { kind: "link", to: `${SETTINGS}/general` },
      };
    case "invitePeople":
      return {
        label: t("settings:implementation.steps.invitePeople"),
        target: {
          kind: "link",
          to: `/dashboard/workspace/${workspaceId}/members`,
        },
      };
    case "reviewRoles":
      return {
        label: t("settings:implementation.steps.reviewRoles"),
        target: { kind: "link", to: `${SETTINGS}/roles` },
      };
    case "firstProject":
      return {
        label: t("settings:implementation.steps.firstProject"),
        target: { kind: "link", to: projects },
      };
    case "firstTask":
      return {
        label: t("settings:implementation.steps.firstTask"),
        target: { kind: "link", to: projects },
      };
    case "firstPage":
      return {
        label: t("settings:implementation.steps.firstPage"),
        target: { kind: "link", to: projects },
      };
    case "site":
      return {
        label: t("settings:implementation.steps.site"),
        target: { kind: "link", to: `${SETTINGS}/sites` },
      };
    case "apps":
      return {
        label: t("settings:implementation.steps.apps"),
        target: { kind: "customize" },
      };
    case "trainPeople":
      return {
        label: t("settings:implementation.steps.trainPeople"),
        target: null,
      };
    case "goLive":
      return {
        label: t("settings:implementation.steps.goLive"),
        target: null,
      };
    default:
      return null;
  }
}

function moduleStep(
  t: TFunction,
  workspaceId: string,
  appKey: string,
  key: string,
): StepView | null {
  if (!INTRO_MODULES.has(appKey)) return null;
  const meta = introContent(t, appKey as IntroModule).steps[key];
  if (!meta) return null;
  return {
    label: meta.label,
    target: {
      kind: "link",
      to: `/dashboard/workspace/${workspaceId}/${appKey}`,
      search: meta.tab ? { tab: meta.tab } : undefined,
    },
  };
}

function sectionTitle(t: TFunction, section: ImplementationSection) {
  switch (section.key) {
    case "workspace":
      return t("settings:implementation.sections.workspace");
    case "work":
      return t("settings:implementation.sections.work");
    case "plant":
      return t("settings:implementation.sections.plant");
    case "golive":
      return t("settings:implementation.sections.golive");
    default:
      return section.appKey && section.appKey in APP_NAME_KEYS
        ? t(APP_NAME_KEYS[section.appKey as AppKey])
        : section.key;
  }
}

/**
 * Settings → Get started: one checklist for setting the workspace up, by its
 * type. Most steps tick themselves once the workspace has the thing; the
 * rest (roles reviewed, people trained, live) are ticked by an admin.
 */
export function ImplementationHub({
  workspaceId,
  canCheck,
}: {
  workspaceId: string;
  canCheck: boolean;
}) {
  const { t } = useTranslation();
  const hub = useImplementationHub(workspaceId);
  const check = useCheckImplementationStep(workspaceId);
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);

  if (hub.isPending) {
    return (
      <div className="flex flex-col gap-8" aria-busy>
        <Skeleton className="h-10 w-full" />
        {[0, 1].map((key) => (
          <SettingsGroup key={key}>
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-4 rounded-full" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </SettingsGroup>
        ))}
      </div>
    );
  }
  if (hub.isError) {
    const denied =
      hub.error instanceof HttpError &&
      (hub.error.status === 403 || hub.error.status === 404);
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {denied
            ? t("settings:implementation.noAccess")
            : t("settings:implementation.loadError")}{" "}
          {!denied && (
            <Button variant="link" size="xs" onClick={() => void hub.refetch()}>
              {t("settings:implementation.retry")}
            </Button>
          )}
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }

  const { done, total, sections } = hub.data;
  const percent = total === 0 ? 100 : Math.round((done / total) * 100);

  const toggle = (key: ManualKey, next: boolean) =>
    check.mutate(
      { stepKey: key, done: next },
      { onError: () => toast.error(t("settings:implementation.saveFailed")) },
    );

  const renderStep = (
    section: ImplementationSection,
    step: ImplementationStep,
  ) => {
    const view = section.appKey
      ? moduleStep(t, workspaceId, section.appKey, step.key)
      : coreStep(t, workspaceId, step.key);
    if (!view) return null;
    const mark = (
      <span
        className={cn(
          "flex size-4.5 shrink-0 items-center justify-center rounded-full border",
          step.done
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border",
        )}
      >
        {step.done && <Check aria-hidden className="size-3" />}
      </span>
    );
    const label = (
      <span className="min-w-0 flex-1 text-start">
        <span
          className={cn(
            "text-sm",
            step.done && "text-muted-foreground line-through",
          )}
        >
          {view.label}
        </span>
        <StepPlanText step={step} />
      </span>
    );
    // Beside the row, never inside its link: a control in a link is no
    // control at all for keyboards and screen readers.
    const planButton = canCheck ? (
      <StepPlanButton
        workspaceId={workspaceId}
        sectionKey={section.key}
        step={step}
        label={view.label}
      />
    ) : null;
    const status = (
      <span className="sr-only">
        {step.done
          ? t("settings:implementation.done")
          : t("settings:implementation.notDone")}
      </span>
    );
    const rowClass =
      "flex min-h-11 w-full min-w-0 flex-1 items-center gap-3 px-4 py-2 text-start";
    const linkClass = cn(
      rowClass,
      "outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    );
    const chevron = (
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
      />
    );

    if (step.manual) {
      const id = `implementation-${section.key}-${step.key}`;
      return (
        <li key={step.key} className="flex items-center">
          <label htmlFor={id} className={cn(rowClass, "cursor-pointer")}>
            <Checkbox
              id={id}
              checked={step.done}
              disabled={!canCheck || check.isPending}
              onCheckedChange={(next) =>
                toggle(step.key as ManualKey, next === true)
              }
            />
            {label}
          </label>
          {view.target?.kind === "link" && (
            <Link
              to={view.target.to}
              className="me-2 flex size-9 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("settings:implementation.openStep", {
                step: view.label,
              })}
            >
              {chevron}
            </Link>
          )}
          {planButton}
        </li>
      );
    }
    if (view.target?.kind === "customize") {
      return (
        <li key={step.key} className="flex items-center">
          <button
            type="button"
            className={cn(linkClass, "cursor-pointer")}
            onClick={() => openCustomize(true)}
          >
            {mark}
            {label}
            {status}
            {chevron}
          </button>
          {planButton}
        </li>
      );
    }
    if (view.target?.kind === "link") {
      return (
        <li key={step.key} className="flex items-center">
          <Link
            to={view.target.to}
            search={view.target.search as never}
            className={linkClass}
          >
            {mark}
            {label}
            {status}
            {chevron}
          </Link>
          {planButton}
        </li>
      );
    }
    return (
      <li key={step.key} className="flex items-center">
        <div className={rowClass}>
          {mark}
          {label}
          {status}
        </div>
        {planButton}
      </li>
    );
  };

  return (
    <>
      <div className="flex flex-col gap-2" data-tip="hub.progress">
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex items-center gap-2 font-medium text-sm">
            <ListChecks aria-hidden className="size-4 text-muted-foreground" />
            {done === total
              ? t("settings:implementation.allDone")
              : t("settings:implementation.progress", { done, total })}
          </span>
          <span className="text-muted-foreground text-sm tabular-nums">
            {t("settings:implementation.percent", { percent })}
          </span>
        </div>
        <Progress
          value={percent}
          aria-label={t("settings:implementation.progressLabel")}
        >
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
        {!canCheck && (
          <p className="text-muted-foreground text-xs">
            {t("settings:implementation.readOnly")}
          </p>
        )}
      </div>
      {sections.map((section) => {
        const sectionDone = section.steps.filter((step) => step.done).length;
        return (
          <SettingsSection
            key={section.key}
            title={sectionTitle(t, section)}
            actions={
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("settings:implementation.sectionProgress", {
                  done: sectionDone,
                  total: section.steps.length,
                })}
              </span>
            }
          >
            <SettingsGroup>
              <ul className="divide-y">
                {section.steps.map((step) => renderStep(section, step))}
              </ul>
            </SettingsGroup>
          </SettingsSection>
        );
      })}
    </>
  );
}
