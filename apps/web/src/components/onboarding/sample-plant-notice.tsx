import { Factory, Trash2 } from "lucide-react";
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
  useRemoveSamplePlant,
  useSamplePlant,
} from "@/hooks/queries/module-help/use-sample-plant";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

// "Remove sample data" for the sample plant: a slim notice on the home page
// while the sample is loaded, and the same action on the first run's last
// step. Only admins see it: the state route needs workspace:manage_settings,
// so nobody else asks for it (every member's home would log a 403).

function useRemoval(workspaceId: string) {
  const { t } = useTranslation();
  const remove = useRemoveSamplePlant(workspaceId);
  const run = () =>
    remove.mutate(undefined, {
      onSuccess: (result) => {
        toast.success(
          t("onboarding:manufacturing.sample.removed"),
          result.kept > 0
            ? {
                description: t("onboarding:manufacturing.sample.kept", {
                  count: result.kept,
                }),
              }
            : undefined,
        );
      },
      onError: () =>
        toast.error(t("onboarding:manufacturing.sample.removeError")),
    });
  return { run, pending: remove.isPending };
}

function ConfirmRemoval({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("onboarding:manufacturing.sample.confirmTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("onboarding:manufacturing.sample.confirmBody")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" size="sm" />}>
            {t("common:actions.cancel")}
          </AlertDialogClose>
          <AlertDialogClose
            render={
              <Button variant="destructive" size="sm" onClick={onConfirm} />
            }
          >
            {t("onboarding:manufacturing.sample.remove")}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The home page's notice while the sample plant is loaded. */
export function SamplePlantNotice({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  // workspace:manage_settings alone, what the state route needs.
  const state = useSamplePlant(
    workspaceId,
    !isCheckingPermissions && canManageWebhooks(),
  );
  const removal = useRemoval(workspaceId);
  const [confirming, setConfirming] = useState(false);
  if (!state.data?.loaded) return null;
  return (
    <section
      aria-label={t("onboarding:manufacturing.notice.title")}
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:p-4"
      data-slot="sample-plant-notice"
    >
      <span
        aria-hidden
        className="hidden size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary sm:flex"
      >
        <Factory className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground text-sm">
          {t("onboarding:manufacturing.notice.title")}
        </p>
        <p className="text-muted-foreground text-sm">
          {t("onboarding:manufacturing.notice.body")}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 self-start sm:min-h-0 sm:self-center"
        loading={removal.pending}
        onClick={() => setConfirming(true)}
      >
        <Trash2 aria-hidden />
        {t("onboarding:manufacturing.sample.remove")}
      </Button>
      <ConfirmRemoval
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={removal.run}
      />
    </section>
  );
}

/** "Remove sample data" under the first run's last step. */
export function SamplePlantDoneLine({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const state = useSamplePlant(workspaceId);
  const removal = useRemoval(workspaceId);
  const [confirming, setConfirming] = useState(false);
  if (state.data && !state.data.loaded) {
    return (
      <p
        role="status"
        className="text-center text-muted-foreground text-xs"
        data-slot="sample-plant-removed"
      >
        {t("onboarding:manufacturing.sample.removed")}
      </p>
    );
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className="min-h-11 w-full text-muted-foreground"
        loading={removal.pending}
        onClick={() => setConfirming(true)}
      >
        <Trash2 aria-hidden />
        {t("onboarding:manufacturing.sample.remove")}
      </Button>
      <ConfirmRemoval
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={removal.run}
      />
    </>
  );
}
