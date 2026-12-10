import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCreateWorkspaceBackup } from "@/hooks/mutations/workspace-backup/use-workspace-backup-mutations";
import { toast } from "@/lib/toast";

/** "Back up now": with or without stored files. */
export function BackupDialog({
  open,
  onOpenChange,
  workspaceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const switchId = useId();
  const [includeFiles, setIncludeFiles] = useState(true);
  const create = useCreateWorkspaceBackup(workspaceId);

  const submit = () =>
    create.mutate(includeFiles, {
      onSuccess: () => {
        toast.success(t("workspaceBackup:toast.started"));
        onOpenChange(false);
      },
      onError: (error) =>
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t("workspaceBackup:toast.startError"),
        ),
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("workspaceBackup:dialog.title")}</DialogTitle>
          <DialogDescription>
            {t("workspaceBackup:dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <Label htmlFor={switchId}>
                {t("workspaceBackup:dialog.includeFiles")}
              </Label>
              <p className="text-muted-foreground text-xs">
                {t("workspaceBackup:dialog.includeFilesHint")}
              </p>
            </div>
            <Switch
              id={switchId}
              checked={includeFiles}
              onCheckedChange={setIncludeFiles}
            />
          </div>
          <p className="mt-4 text-muted-foreground text-xs">
            {t("workspaceBackup:dialog.leftOut")}
          </p>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("common:actions.cancel")}
          </DialogClose>
          <Button onClick={submit} loading={create.isPending}>
            {t("workspaceBackup:dialog.submit")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export default BackupDialog;
