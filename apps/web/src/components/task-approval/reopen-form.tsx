import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useReopenLockedTask } from "@/hooks/mutations/task-approval/use-task-approval-mutations";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { toast } from "@/lib/toast";

const CLOSED_GROUPS = new Set(["completed", "cancelled", "triage"]);
const MAX_REASON_LENGTH = 2000;

/**
 * Moves a locked task back to an open column, with a reason that goes into
 * its history. Only shown to people allowed to reopen locked tasks.
 */
export default function ReopenForm({
  taskId,
  projectId,
  onDone,
  onCancel,
}: {
  taskId: string;
  projectId: string;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { data: columns = [] } = useGetColumns(projectId);
  const reopen = useReopenLockedTask(taskId);
  const open = columns
    .filter((column) => !CLOSED_GROUPS.has(column.group))
    .sort((a, b) => a.position - b.position);
  const [status, setStatus] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const target = status ?? open[0]?.slug ?? null;
  const targetName = open.find((column) => column.slug === target)?.name;

  const submit = () => {
    if (!target || !reason.trim()) return;
    reopen.mutate(
      { status: target, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t("approvals:reopen.success"));
          onDone?.();
        },
        onError: (error) =>
          toast.error(error.message || t("approvals:reopen.error")),
      },
    );
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-column`}>{t("approvals:reopen.column")}</Label>
        <Select
          value={target ?? ""}
          onValueChange={(value) => {
            if (typeof value === "string") setStatus(value);
          }}
        >
          <SelectTrigger id={`${id}-column`}>
            <SelectValue>{targetName ?? ""}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {open.map((column) => (
              <SelectItem key={column.id} value={column.slug}>
                {column.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-reason`}>{t("approvals:reopen.reason")}</Label>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t("approvals:reopen.reasonPlaceholder")}
          rows={2}
        />
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            disabled={reopen.isPending}
            onClick={onCancel}
            className="max-sm:w-full"
          >
            {t("common:actions.cancel")}
          </Button>
        )}
        <Button
          type="submit"
          disabled={!target || !reason.trim()}
          loading={reopen.isPending}
          className="max-sm:w-full"
        >
          {t("approvals:reopen.submit")}
        </Button>
      </div>
    </form>
  );
}
