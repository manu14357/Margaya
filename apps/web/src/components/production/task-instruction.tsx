import { Link } from "@tanstack/react-router";
import { BookOpenCheck, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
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
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import type {
  AssignedInstruction,
  RunTarget,
} from "@/fetchers/production/instructions";
import {
  useAssignedInstruction,
  useTaskInstructionMutations,
} from "@/hooks/queries/production/use-instructions";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { useSharedDeviceMode } from "@/lib/shared-device";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { toast } from "@/lib/toast";
import { InstructionPicker } from "./instruction-picker";
import { RunStatusBadge } from "./instruction-use-lists";
import {
  useInstructionStateText,
  useOpenInstruction,
} from "./operation-instruction";

/**
 * The task sidebar's "Work instruction": the one people follow for this
 * task, where it stands, and the button that opens it. Nothing while
 * Production is off, so other workspaces make no request.
 */
export default function TaskInstruction({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const onDevice = useSharedDeviceMode();
  const { canReadWorkInstructions, canRunWorkInstructions, canUpdateTasks } =
    useWorkspacePermission();
  const readable = apps.isEnabled("production") && canReadWorkInstructions();
  const target: RunTarget = { type: "task", id: task.id };
  const { data, isError } = useAssignedInstruction(
    workspaceId,
    target,
    readable,
  );
  const stateText = useInstructionStateText();
  const { start, openRun, pending } = useOpenInstruction(workspaceId, target);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);

  if (!readable || (!data && !isError)) return null;
  const editable = canUpdateTasks() && !onDevice;
  const stack = layout === "stack";
  const instruction = data?.instruction ?? null;
  // The compact row keeps to what the task has; adding one is desk work.
  if (!isError && !instruction && !(editable && stack)) return null;
  if (isError || !data) {
    return (
      <span role="alert" className="px-1.5 text-destructive text-xs">
        {t("production:instructions.task.loadError")}
      </span>
    );
  }

  const dialog = editing && (
    <LinkDialog
      workspaceId={workspaceId}
      taskId={task.id}
      assigned={data}
      onClose={() => setEditing(false)}
    />
  );
  if (!instruction) {
    return (
      <>
        <Button
          variant="ghost"
          size="xs"
          className="justify-start px-1.5 font-normal text-muted-foreground"
          onClick={() => setEditing(true)}
        >
          <Plus aria-hidden />
          {t("production:instructions.task.add")}
        </Button>
        {dialog}
      </>
    );
  }

  const last = data.open ?? data.finished;
  const canRun = canRunWorkInstructions() && data.version !== null;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              className={cn(
                "min-w-0 max-w-full justify-start px-1.5 font-normal",
                !stack && "max-w-56",
              )}
              aria-label={`${t("production:instructions.task.label")}: ${instruction.name}`}
            />
          }
        >
          <BookOpenCheck aria-hidden className="text-muted-foreground" />
          <span className="min-w-0 truncate">{instruction.name}</span>
          {last ? (
            <RunStatusBadge run={last} />
          ) : (
            data.required && (
              <Badge variant="outline" size="sm">
                {t("production:instructions.task.requiredShort")}
              </Badge>
            )
          )}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-80 max-w-[calc(100vw-2rem)] space-y-3 p-3"
        >
          <div className="space-y-1">
            {onDevice ? (
              <p className="break-words font-medium text-sm">
                {instruction.name}
              </p>
            ) : (
              <Link
                to="/dashboard/workspace/$workspaceId/production/instructions/$instructionId"
                params={{ workspaceId, instructionId: instruction.id }}
                className="break-words font-medium text-sm underline-offset-2 hover:underline"
              >
                {instruction.number} · {instruction.name}
              </Link>
            )}
            <p className="break-words text-muted-foreground text-xs">
              {last || !data.version
                ? stateText(data)
                : data.required
                  ? t("production:instructions.task.required")
                  : t("production:instructions.operation.optional")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canRun && (!data.finished || data.open) && (
              <Button
                size="sm"
                loading={pending}
                onClick={() => start(null, data.open?.id)}
              >
                {data.open
                  ? t("production:instructions.operation.resume")
                  : t("production:instructions.operation.open")}
              </Button>
            )}
            {last && (last === data.finished || !canRun) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openRun(last.id)}
              >
                {t("production:instructions.operation.view")}
              </Button>
            )}
            {canRun && data.finished && !data.open && (
              <Button
                size="sm"
                variant="ghost"
                loading={pending}
                onClick={() => start()}
              >
                {t("production:instructions.operation.again")}
              </Button>
            )}
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setEditing(true);
                }}
              >
                {t("production:instructions.task.change")}
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {dialog}
    </>
  );
}

/** Chooses the task's instruction, or takes it away. */
function LinkDialog({
  workspaceId,
  taskId,
  assigned,
  onClose,
}: {
  workspaceId: string;
  taskId: string;
  assigned: AssignedInstruction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { link, unlink } = useTaskInstructionMutations(workspaceId, taskId);
  const current = assigned.instruction?.id ?? null;
  const [value, setValue] = useState(current);
  const [required, setRequired] = useState(current ? assigned.required : true);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      if (value) {
        await link.mutateAsync({ instructionId: value, required });
        toast.success(t("production:instructions.task.saved"));
      } else if (current) {
        await unlink.mutateAsync();
        toast.success(t("production:instructions.task.removed"));
      }
      onClose();
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.form.saveFailed")),
      );
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={save} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("production:instructions.task.dialogTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("production:instructions.task.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-instruction`}>
                {t("production:instructions.task.label")}
              </Label>
              <InstructionPicker
                id={`${id}-instruction`}
                workspaceId={workspaceId}
                value={value}
                onChange={setValue}
              />
            </div>
            {value && (
              <label
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                htmlFor={`${id}-required`}
              >
                <Switch
                  id={`${id}-required`}
                  checked={required}
                  onCheckedChange={(checked) => setRequired(Boolean(checked))}
                />
                {t("production:instructions.task.required")}
              </label>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("production:instructions.task.cancel")}
            </Button>
            <Button
              type="submit"
              loading={link.isPending || unlink.isPending}
              disabled={!value && !current}
            >
              {t("production:instructions.task.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
