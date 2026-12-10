import { PauseCircle } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCostDate } from "@/components/costing/use-cost-date";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useHoldProject } from "@/hooks/mutations/project/use-hold-project";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

const MAX_REASON = 500;

/**
 * Project settings' "On hold" row (project:hold): put the project on hold,
 * after a confirmation that takes an optional reason, or resume it. The
 * current state shows either way.
 */
export default function ProjectHoldSetting({
  projectId,
  workspaceId,
}: {
  projectId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { fullDay } = useCostDate();
  const { canHoldProjects, isCheckingPermissions } = useWorkspacePermission();
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const hold = useHoldProject();
  const [confirming, setConfirming] = useState(false);

  if (isCheckingPermissions || !canHoldProjects() || !project) return null;
  const heldAt = project.heldAt ?? null;

  const change = (held: boolean, reason?: string) =>
    hold.mutate(
      { projectId, workspaceId, held, reason: held ? reason : undefined },
      {
        onSuccess: () => {
          setConfirming(false);
          toast.success(
            held ? t("costing:hold.held") : t("costing:hold.resumed"),
          );
        },
        onError: (failure) =>
          toast.error(failure.message || t("costing:hold.error")),
      },
    );

  return (
    <SettingsSection
      title={t("costing:hold.title")}
      description={t("costing:hold.description")}
    >
      <SettingsGroup>
        {heldAt ? (
          <SettingsRow
            label={t("costing:hold.isHeld", { date: fullDay(heldAt) })}
            description={
              project.holdReason
                ? t("costing:hold.reasonShown", { reason: project.holdReason })
                : t("costing:hold.noTime")
            }
          >
            <Button
              size="sm"
              variant="outline"
              loading={hold.isPending}
              onClick={() => change(false)}
            >
              {t("costing:hold.resume")}
            </Button>
          </SettingsRow>
        ) : (
          <SettingsRow
            label={t("costing:hold.notHeld")}
            description={t("costing:hold.noTimeAfter")}
          >
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirming(true)}
            >
              <PauseCircle aria-hidden />
              {t("costing:hold.hold")}
            </Button>
          </SettingsRow>
        )}
      </SettingsGroup>
      <ProjectHoldDialog
        open={confirming}
        projectName={project.name}
        pending={hold.isPending}
        onOpenChange={setConfirming}
        onConfirm={(reason) => change(true, reason)}
      />
    </SettingsSection>
  );
}

/** Confirms putting a project on hold, with an optional reason. */
export function ProjectHoldDialog({
  open,
  projectName,
  pending,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  projectName: string;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setReason("");
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm(reason.trim() || undefined);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => !pending && onOpenChange(next)}
    >
      <AlertDialogPopup>
        <form onSubmit={submit} className="contents">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("costing:hold.confirmTitle", { name: projectName })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("costing:hold.confirmDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5 px-6 pb-2">
            <Label htmlFor={reasonId}>{t("costing:hold.reasonOptional")}</Label>
            <Textarea
              id={reasonId}
              value={reason}
              maxLength={MAX_REASON}
              placeholder={t("costing:hold.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" size="sm" loading={pending}>
              {t("costing:hold.hold")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
