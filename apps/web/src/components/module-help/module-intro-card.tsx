import { APP_DEFINITIONS } from "@margaya/apps";
import { BookOpen, Check, ChevronRight, Database, X } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { setHints, useHints } from "@/components/tips/hints-store";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

type ModuleIntroProps = {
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
};

/**
 * What a module is for, on its first tab. It belongs to that screen's hints:
 * with the bulb lit it says what the module does, its setup steps (each
 * opens the tab where it is done), its words and, for admins, sample data.
 * With the bulb off there is nothing, except one line for the admin of a
 * module nobody has set up yet: the way to the steps and the sample data.
 */
export function ModuleIntroCard(props: ModuleIntroProps) {
  const { module, workspaceId } = props;
  const { on } = useHints();
  const dismissed = useUserPreferencesStore((state) =>
    state.dismissedModuleIntros.includes(module),
  );
  const { canManageWorkspace, isCheckingPermissions } =
    useWorkspacePermission();
  const mayManage = !isCheckingPermissions && canManageWorkspace();
  // The checklist needs the module's own read permission (quality_issue:read
  // for Quality; a page under an app needs that app's). Someone who opens the
  // module for another tab only, such as a technician on Gauges, would get a
  // 403 for it.
  const { data: mine } = useMyWorkspacePermissions();
  const mayReadSetup = holdsPermission(
    mine?.permissions,
    APP_DEFINITIONS[introApp(module)].readPermission,
  );
  const wanted = on || (mayManage && !dismissed);
  const { data } = useModuleSetup(workspaceId, module, wanted && mayReadSetup);

  if (on) return <IntroPanel {...props} data={data} mayManage={mayManage} />;
  const untouched =
    data && !data.sampleData.loaded && !data.steps.some((step) => step.done);
  if (!wanted || !untouched) return null;
  return <SetupLine {...props} data={data} />;
}

type SetupData = NonNullable<ReturnType<typeof useModuleSetup>["data"]>;

/** Loads the sample data; the tooltip says what that does. */
function LoadSampleButton({
  module,
  workspaceId,
}: Pick<ModuleIntroProps, "module" | "workspaceId">) {
  const { t, i18n } = useTranslation();
  // Sample data is an app's (a page under an app has none of its own; its
  // checklist says so with sampleData.available false).
  const load = useLoadModuleSampleData(workspaceId, introApp(module));
  return (
    <Explained text={t("setupChecklist:sampleData.loadHint")}>
      <Button
        size="xs"
        variant="outline"
        className="pointer-coarse:min-h-11"
        loading={load.isPending}
        onClick={() =>
          load.mutate(i18n.language, {
            onSuccess: () =>
              toast.success(t("setupChecklist:sampleData.loadedToast")),
            onError: () =>
              toast.error(t("setupChecklist:sampleData.loadError")),
          })
        }
      >
        <Database aria-hidden />
        {t("setupChecklist:sampleData.load")}
      </Button>
    </Explained>
  );
}

function Explained({
  text,
  children,
}: {
  text: string;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent className="max-w-64">{text}</TooltipContent>
    </Tooltip>
  );
}

/** One quiet line on a module that nothing was set up in yet. */
function SetupLine({
  module,
  workspaceId,
  className,
  data,
}: ModuleIntroProps & { data: SetupData }) {
  const { t } = useTranslation();
  const dismiss = useUserPreferencesStore((state) => state.dismissModuleIntro);
  const Icon = introContent(t, module).icon;
  return (
    <section
      aria-label={t("moduleIntro:checklist")}
      className={cn(
        "mx-3 mt-3 mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border/80 border-dashed bg-card py-1.5 ps-3 pe-1.5 sm:mx-4",
        className,
      )}
      data-slot="module-setup-line"
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 text-muted-foreground text-xs sm:text-[13px]">
        {t("moduleIntro:start.text")}
      </p>
      <Button
        size="icon-xs"
        variant="ghost"
        className="text-muted-foreground sm:order-last pointer-coarse:size-11"
        aria-label={t("moduleIntro:dismiss")}
        title={t("moduleIntro:dismiss")}
        onClick={() => {
          dismiss(module);
          toast.info(t("moduleIntro:dismissed"));
        }}
      >
        <X aria-hidden />
      </Button>
      <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
        <Button
          size="xs"
          variant="outline"
          className="pointer-coarse:min-h-11"
          onClick={() => setHints(true, { card: false })}
        >
          {t("moduleIntro:start.steps")}
        </Button>
        {data.sampleData.available && (
          <LoadSampleButton module={module} workspaceId={workspaceId} />
        )}
      </div>
    </section>
  );
}

function IntroPanel({
  module,
  workspaceId,
  onOpenTab,
  tabs,
  className,
  data,
  mayManage,
}: ModuleIntroProps & { data: SetupData | undefined; mayManage: boolean }) {
  const { t } = useTranslation();
  const remove = useRemoveModuleSampleData(workspaceId, introApp(module));
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const content = introContent(t, module);
  const Icon = content.icon;
  const titleId = `module-intro-${module}`;
  const steps = data?.steps ?? [];
  const done = steps.filter((step) => step.done).length;
  const allDone = done === steps.length;
  const sample = data?.sampleData;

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
        "mx-3 mt-3 mb-2 shrink-0 rounded-xl border border-(--hint-edge) bg-card sm:mx-4",
        className,
      )}
      data-slot="module-intro"
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2.5 p-3 sm:px-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--hint-tint) text-(--hint-strong)">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 flex-1 basis-52">
          <h2 id={titleId} className="font-semibold text-sm leading-5">
            {content.title}
          </h2>
          <p className="max-w-3xl text-[13px] text-muted-foreground leading-5">
            {content.description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
          <Button
            size="xs"
            variant="outline"
            className="pointer-coarse:min-h-11"
            onClick={() => setGlossaryOpen(true)}
          >
            <BookOpen aria-hidden />
            {t("moduleIntro:glossary")}
          </Button>
          {sample?.available && mayManage && !sample.loaded && (
            <LoadSampleButton module={module} workspaceId={workspaceId} />
          )}
          {sample?.available && mayManage && sample.loaded && (
            <Explained
              text={t("setupChecklist:sampleData.loaded", {
                count: sample.recordCount,
              })}
            >
              <Button
                size="xs"
                variant="outline"
                className="pointer-coarse:min-h-11"
                onClick={() => setConfirmRemove(true)}
              >
                <Database aria-hidden />
                {t("setupChecklist:sampleData.remove")}
              </Button>
            </Explained>
          )}
        </div>
      </div>

      {steps.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border/70 border-t px-3 py-2 sm:px-4">
          <h3 className="shrink-0 font-medium text-xs">
            {t("moduleIntro:checklist")}{" "}
            <span className="font-normal text-muted-foreground tabular-nums">
              {t("moduleIntro:progress", { done, total: steps.length })}
            </span>
          </h3>
          {allDone ? (
            <Check aria-hidden className="size-4 text-success" />
          ) : (
            <ol className="flex min-w-0 flex-wrap gap-1.5">
              {steps.map((step) => {
                const meta = content.steps[step.key];
                if (!meta) return null;
                const open =
                  !step.done &&
                  meta.tab &&
                  onOpenTab &&
                  (!tabs || tabs.includes(meta.tab))
                    ? meta.tab
                    : null;
                return (
                  <SetupStep
                    key={step.key}
                    done={step.done}
                    onOpen={open ? () => onOpenTab?.(open) : undefined}
                  >
                    {meta.label}
                  </SetupStep>
                );
              })}
            </ol>
          )}
        </div>
      )}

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

/** One setup step: a tick when done, else a way to where it is done. */
function SetupStep({
  done,
  onOpen,
  children,
}: {
  done: boolean;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const chip = cn(
    "flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 text-start text-xs pointer-coarse:min-h-11",
    done
      ? "border-transparent bg-muted text-muted-foreground"
      : "border-border bg-background",
  );
  const body = (
    <>
      {done ? (
        <Check aria-hidden className="size-3.5 shrink-0 text-success" />
      ) : (
        <span
          aria-hidden
          className="size-3 shrink-0 rounded-full border-[1.5px] border-muted-foreground/60"
        />
      )}
      <span>{children}</span>
      {done && <span className="sr-only">{t("setupChecklist:done")}</span>}
      {onOpen && (
        <>
          <span className="sr-only">{t("setupChecklist:open")}</span>
          <ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
          />
        </>
      )}
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          className={cn(
            chip,
            "cursor-pointer outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          )}
          onClick={onOpen}
        >
          {body}
        </button>
      ) : (
        <span className={chip}>{body}</span>
      )}
    </li>
  );
}
