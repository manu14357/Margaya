import { Puzzle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AvailableExtension } from "@/fetchers/workspace-extension/extensions";
import { useAvailableExtensions } from "@/hooks/queries/workspace-extension/use-extensions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { ExtensionFrame } from "./extension-frame";

/**
 * The task sidebar's extension buttons: one per task-button extension the
 * viewer may open, each opening the extension in a sandboxed frame with the
 * task as its context. Nothing shows while there are none.
 */
export default function TaskExtensionButtons({
  task,
  workspaceId,
  layout,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const { isGuest, isCheckingPermissions } = useWorkspacePermission();
  const available = useAvailableExtensions(
    workspaceId,
    "task_button",
    !isGuest && !isCheckingPermissions,
  );
  const [open, setOpen] = useState<AvailableExtension | null>(null);
  const extensions = available.data ?? [];
  if (extensions.length === 0) return null;
  const stack = layout === "stack";

  return (
    <>
      {extensions.map((extension) => (
        <Button
          key={extension.id}
          variant="ghost"
          size="sm"
          className={cn("h-7 justify-start gap-1.5 px-1.5", stack && "w-full")}
          onClick={() => setOpen(extension)}
        >
          <Puzzle aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="min-w-0 truncate text-xs">{extension.name}</span>
        </Button>
      ))}
      <Dialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
      >
        <DialogContent className="flex h-[min(85vh,48rem)] flex-col gap-0 p-0 sm:max-w-4xl">
          <DialogHeader className="border-b px-4 py-3">
            <DialogTitle>{open?.name}</DialogTitle>
            <DialogDescription className="sr-only">
              {t("settings:extensions.frame.taskDescription")}
            </DialogDescription>
          </DialogHeader>
          {open && (
            <ExtensionFrame
              key={`${open.id}:${task.id}`}
              workspaceId={workspaceId}
              extension={open}
              context={{ taskId: task.id }}
              className="min-h-0 flex-1 rounded-b-2xl"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
