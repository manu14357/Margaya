import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type SharedDevice,
  type SharedDeviceSetupLink,
  sharedDeviceErrorMessage,
} from "@/fetchers/shared-device/shared-devices";
import {
  useEnrollSharedDevice,
  useUpdateSharedDevice,
} from "@/hooks/mutations/shared-device/use-shared-device-mutations";
import { toast } from "@/lib/toast";

type Project = { id: string; name: string };

/**
 * Adds a device (and shows its first setup link) or edits one: its name,
 * where it is, and the projects it is limited to.
 */
export function SharedDeviceDialog({
  workspaceId,
  device,
  open,
  projects,
  onClose,
  onEnrolled,
}: {
  workspaceId: string;
  /** The device to edit; null adds a new one. */
  device: SharedDevice | null;
  open: boolean;
  projects: Project[];
  onClose: () => void;
  onEnrolled: (link: SharedDeviceSetupLink) => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [limit, setLimit] = useState(false);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const enroll = useEnrollSharedDevice();
  const update = useUpdateSharedDevice();

  useEffect(() => {
    if (!open) return;
    setName(device?.name ?? "");
    setLocation(device?.location ?? "");
    setLimit(Boolean(device?.projectIds?.length));
    setProjectIds(device?.projectIds ?? []);
  }, [open, device]);

  const pending = enroll.isPending || update.isPending;
  const invalid = !name.trim() || (limit && projectIds.length === 0);

  const submit = async () => {
    if (invalid) return;
    const body = {
      name: name.trim(),
      location: location.trim() || null,
      projectIds: limit ? projectIds : null,
    };
    try {
      if (device) {
        await update.mutateAsync({ id: device.id, changes: body });
        toast.success(t("settings:sharedDevices.toast.saved"));
        onClose();
      } else {
        onEnrolled(await enroll.mutateAsync({ workspaceId, device: body }));
      }
    } catch (error) {
      toast.error(
        sharedDeviceErrorMessage(error) ??
          t("settings:sharedDevices.toast.error"),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {device
                ? t("settings:sharedDevices.dialog.editTitle")
                : t("settings:sharedDevices.dialog.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {device
                ? t("settings:sharedDevices.dialog.editDescription")
                : t("settings:sharedDevices.dialog.addDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-name`}>
                {t("settings:sharedDevices.dialog.name")}
              </Label>
              <Input
                id={`${ids}-name`}
                value={name}
                maxLength={80}
                required
                autoFocus
                placeholder={t("settings:sharedDevices.dialog.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-location`}>
                {t("settings:sharedDevices.dialog.location")}
              </Label>
              <Input
                id={`${ids}-location`}
                value={location}
                maxLength={120}
                placeholder={t(
                  "settings:sharedDevices.dialog.locationPlaceholder",
                )}
                onChange={(event) => setLocation(event.target.value)}
              />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 font-medium text-sm">
                {t("settings:sharedDevices.dialog.projects")}
              </legend>
              <label
                htmlFor={`${ids}-limit`}
                className="flex items-center gap-3 text-sm"
              >
                <Checkbox
                  id={`${ids}-limit`}
                  checked={limit}
                  onCheckedChange={(value) => setLimit(Boolean(value))}
                />
                {t("settings:sharedDevices.dialog.limit")}
              </label>
              {limit ? (
                <div className="flex max-h-56 flex-col gap-2 overflow-y-auto rounded-lg border p-3">
                  {projects.length === 0 ? (
                    <p className="text-muted-foreground text-xs">
                      {t("settings:sharedDevices.dialog.noProjects")}
                    </p>
                  ) : (
                    projects.map((project) => (
                      <label
                        key={project.id}
                        htmlFor={`${ids}-project-${project.id}`}
                        className="flex items-center gap-3 text-sm"
                      >
                        <Checkbox
                          id={`${ids}-project-${project.id}`}
                          checked={projectIds.includes(project.id)}
                          onCheckedChange={(value) =>
                            setProjectIds((current) =>
                              value
                                ? [...current, project.id]
                                : current.filter((id) => id !== project.id),
                            )
                          }
                        />
                        {project.name}
                      </label>
                    ))
                  )}
                </div>
              ) : null}
              <p className="text-muted-foreground text-xs">
                {t("settings:sharedDevices.dialog.projectsHint")}
              </p>
            </fieldset>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={pending}
              disabled={invalid || pending}
            >
              {device
                ? t("settings:sharedDevices.dialog.save")
                : t("settings:sharedDevices.dialog.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
