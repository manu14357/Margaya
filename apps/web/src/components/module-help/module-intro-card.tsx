import { APP_DEFINITIONS } from "@margaya/apps";
import { BookOpen, Check, ChevronRight, Database, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  useLoadModuleSampleData,
  useRemoveModuleSampleData,
} from "@/hooks/mutations/module-help/use-module-sample-data";
import { useModuleSetup } from "@/hooks/queries/module-help/use-module-setup";
import { useMyWorkspacePermissions } from "@/hooks/queries/workspace/use-my-workspace-permissions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { holdsPermission } from "@/lib/workspace-apps";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { GlossaryDialog } from "./glossary-dialog";
import {
  type IntroModule,
  introApp,
  introContent,
} from "./module-intro-content";

/**
 * A module's intro, on its first screen: what the module is for, its setup
 * checklist (each step opens the tab where it is done), the glossary and,
 * for admins, sample data to try it with. Hidden per person once dismissed
 * (a synced preference; Help brings it back), and on its own once every
 * step is done and no sample data is loaded.
 */
export function ModuleIntroCard({
  module,
  workspaceId,
  onOpenTab,
  tabs,
  className,
}: {
  module: IntroModule;
  workspaceId: string;
  /** Opens the page tab where a step is done. */
  onOpenTab?: (tab: string) => void;
  /**
   * The tabs this person's role shows. A step on any other tab is not a
   * link: opening it would only land on the first tab again.
   */
  tabs?: readonly string[];
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const dismissed = useUserPreferencesStore((state) =>
    state.dismissedModuleIntros.includes(module),
  );
  const dismiss = useUserPreferencesStore((state) => state.dismissModuleIntro);
  const { canManageWorkspace, isCheckingPermissions } =
    useWorkspacePermission();
  // The checklist needs the module's own read permission (quality_issue:read
  // for Quality; a page under an app needs that app's). Someone who opens the module for another tab only, such as
  // a technician on Gauges, would get a 403 for it.
  const { data: mine } = useMyWorkspacePermissions();
  const mayReadSetup = holdsPermission(
    mine?.permissions,
    APP_DEFINITIONS[introApp(module)].readPermission,
  );
  const setup = useModuleSetup(workspaceId, module, !dismissed && mayReadSetup);
  // Sample data is an app's (a page under an app has none of its own; its
  // checklist says so with sampleData.available false).
  const load = useLoadModuleSampleData(workspaceId, introApp(module));
  const remove = useRemoveModuleSampleData(workspaceId, introApp(module));
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const data = setup.data;
  if (dismissed || !data) return null;
  const done = data.steps.filter((step) => step.done).length;
  const total = data.steps.length;
  const sample = data.sampleData;
  if (done === total && !sample.loaded) return null;

  const content = introContent(t, module);
  const Icon = content.icon;
  const mayManage = !isCheckingPermissions && canManageWorkspace();
  const titleId = `module-intro-${module}`;

  const loadSample = () =>
    load.mutate(i18n.language, {
      onSuccess: () =>
        toast.success(t("setupChecklist:sampleData.loadedToast")),
      onError: () => toast.error(t("setupChecklist:sampleData.loadError")),
    });
  const removeSample = () =>
    remove.mutate(undefined, {
      onSuccess: (result) => {
        setConfirmRemove(false);
        if (result.kept > 0) {
          toast.success(
            t("setupChecklist:sampleData.keptToast", { count: result.kept }),
          );
        } else {
          toast.success(t("setupChecklist:sampleData.removedToast"));
        }
      },
      onError: () => toast.error(t("setupChecklist:sampleData.removeError")),
    });

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "relative mx-3 mt-3 shrink-0 rounded-xl border border-border/80 bg-card p-3 shadow-xs/5 sm:mx-4 sm:p-4",
        className,
      )}
      data-slot="module-intro"
      data-tip="page.intro"
    >
      <Button
        size="icon-sm"
        variant="ghost"
        className="absolute end-1.5 top-1.5"
        aria-label={t("moduleIntro:dismiss")}
        title={t("moduleIntro:dismiss")}
        onClick={() => {
          dismiss(module);
          toast.info(t("moduleIntro:dismissed"));
        }}
      >
        <X aria-hidden />
      </Button>

      <div className="flex gap-3 pe-8">
        <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:flex">
          <Icon aria-hidden className="size-4.5" />
        </span>
        <div className="min-w-0 space-y-1">
          <h2 id={titleId} className="font-semibold text-sm">
            {content.title}
          </h2>
          <p className="max-w-prose text-muted-foreground text-xs leading-relaxed sm:text-sm">
            {content.description}
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] md:gap-4">
        <div className="min-w-0">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <h3 className="font-medium text-muted-foreground text-xs">
              {t("moduleIntro:checklist")}
            </h3>
            <span className="text-muted-foreground text-xs tabular-nums">
              {done === total
                ? t("moduleIntro:allDone")
                : t("moduleIntro:progress", { done, total })}
            </span>
          </div>
          <ol className="grid gap-1 sm:grid-cols-2">
            {data.steps.map((step) => {
              const meta = content.steps[step.key];
              if (!meta) return null;
              const open =
                meta.tab && onOpenTab && (!tabs || tabs.includes(meta.tab))
                  ? meta.tab
                  : null;
              const body = (
                <>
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
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-start",
                      step.done && "text-muted-foreground line-through",
                    )}
                  >
                    {meta.label}
                  </span>
                  <span className="sr-only">
                    {step.done
                      ? t("setupChecklist:done")
                      : open
                        ? t("setupChecklist:open")
                        : ""}
                  </span>
                  {open && !step.done && (
                    <ChevronRight
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
                    />
                  )}
                </>
              );
              const rowClass =
                "flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-xs sm:text-sm pointer-coarse:min-h-11";
              return (
                <li key={step.key}>
                  {open ? (
                    <button
                      type="button"
                      className={cn(
                        rowClass,
                        "cursor-pointer outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                      )}
                      onClick={() => onOpenTab?.(open)}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={rowClass}>{body}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex min-w-0 flex-col gap-2 border-border/70 border-t pt-3 md:border-t-0 md:border-s md:ps-4 md:pt-0">
          <Button
            size="sm"
            variant="ghost"
            className="justify-start self-start"
            onClick={() => setGlossaryOpen(true)}
          >
            <BookOpen aria-hidden />
            {t("moduleIntro:glossary")}
          </Button>
          {sample.available && (sample.loaded || mayManage) && (
            <div className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
                <Database aria-hidden className="size-3.5" />
                {t("setupChecklist:sampleData.title")}
              </h3>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {sample.loaded
                  ? t("setupChecklist:sampleData.loaded", {
                      count: sample.recordCount,
                    })
                  : t("setupChecklist:sampleData.loadHint")}
              </p>
              {mayManage &&
                (sample.loaded ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmRemove(true)}
                  >
                    {t("setupChecklist:sampleData.remove")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={load.isPending}
                    onClick={loadSample}
                  >
                    {t("setupChecklist:sampleData.load")}
                  </Button>
                ))}
            </div>
          )}
        </div>
      </div>

      <GlossaryDialog
        open={glossaryOpen}
        onOpenChange={setGlossaryOpen}
        category={module}
      />
      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("setupChecklist:sampleData.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("setupChecklist:sampleData.removeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("setupChecklist:sampleData.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={removeSample}
            >
              {t("setupChecklist:sampleData.removeConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
