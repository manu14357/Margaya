import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { RecordRef } from "@/fetchers/app-record/app-record";
import { useCreateTaskFromRecord } from "@/hooks/mutations/app-record/use-app-record-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { toast } from "@/lib/toast";

type CreateTaskFromRecordDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recordRef: RecordRef;
  defaultTitle?: string;
};

/**
 * "Create task" from an app record: a title in a chosen project. The task
 * starts in the project's entry column and is linked to the record.
 */
export default function CreateTaskFromRecordDialog({
  open,
  onOpenChange,
  recordRef,
  defaultTitle = "",
}: CreateTaskFromRecordDialogProps) {
  const { t } = useTranslation();
  const ids = { project: useId(), title: useId(), details: useId() };
  const navigate = useNavigate();
  const { data: projects, isLoading } = useGetProjects({
    workspaceId: recordRef.workspaceId,
  });
  const create = useCreateTaskFromRecord(recordRef);
  const [projectId, setProjectId] = useState("");
  const [title, setTitle] = useState(defaultTitle);
  const [details, setDetails] = useState("");

  useEffect(() => {
    if (open) {
      setTitle(defaultTitle);
      setDetails("");
    }
  }, [open, defaultTitle]);

  const choices = (projects ?? []).filter(
    (project) => !("archivedAt" in project && project.archivedAt),
  );
  const chosen = choices.find((project) => project.id === projectId);
  const canSubmit = Boolean(chosen && title.trim()) && !create.isPending;

  const submit = () => {
    if (!chosen || !title.trim()) return;
    create.mutate(
      {
        projectId: chosen.id,
        title: title.trim(),
        ...(details.trim() ? { description: details.trim() } : {}),
      },
      {
        onSuccess: (task) => {
          toast.success(t("records:createTask.created"), {
            action: {
              label: t("records:createTask.open"),
              onClick: () =>
                void navigate({
                  to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
                  params: {
                    workspaceId: recordRef.workspaceId,
                    projectId: task.projectId,
                    taskId: task.taskId,
                  },
                }),
            },
          });
          onOpenChange(false);
        },
        onError: (error) =>
          toast.error(error.message || t("records:createTask.error")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("records:createTask.title")}</DialogTitle>
            <DialogDescription>
              {t("records:createTask.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.project}>
                {t("records:createTask.project")}
              </Label>
              {!isLoading && choices.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("records:createTask.noProjects")}
                </p>
              ) : (
                <Select
                  value={projectId}
                  onValueChange={(value) => setProjectId(String(value ?? ""))}
                >
                  <SelectTrigger id={ids.project} className="w-full">
                    <SelectValue>
                      {chosen?.name ??
                        t("records:createTask.projectPlaceholder")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.title}>
                {t("records:createTask.taskTitle")}
              </Label>
              <Input
                id={ids.title}
                value={title}
                maxLength={500}
                required
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.details}>
                {t("records:createTask.details")}
              </Label>
              <Textarea
                id={ids.details}
                value={details}
                rows={3}
                onChange={(event) => setDetails(event.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("records:createTask.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              loading={create.isPending}
            >
              {t("records:createTask.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
