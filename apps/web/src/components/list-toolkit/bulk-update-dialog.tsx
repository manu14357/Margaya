import type { QueryKey } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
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
import type { BulkUpdateResult, ListKey } from "@/fetchers/list-view/list-view";
import { useBulkUpdateRows } from "@/hooks/mutations/list-view/use-list-view-mutations";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { toast } from "@/lib/toast";

// Bulk "change one field": one field from the list's short allow-list, one
// value, sent by the API to each chosen record's own update, row by row.
// Rows that may not change are listed with the reason; nothing is skipped
// silently. The fields must match the API's list (list-view/lists.ts).

export type BulkFieldOption = {
  name: string;
  label: string;
  kind: "member" | "day" | "choice";
  /** May be cleared (no one, no day). */
  clearable?: boolean;
  options?: readonly { value: string; label: string }[];
};

export type BulkRow = { id: string; label: string };

export function BulkUpdateDialog({
  workspaceId,
  list,
  fields,
  rows,
  invalidate,
  onOpenChange,
  onDone,
}: {
  workspaceId: string;
  list: ListKey;
  fields: readonly BulkFieldOption[];
  rows: readonly BulkRow[];
  /** The list's query key, refetched afterwards. */
  invalidate: QueryKey;
  onOpenChange: (open: boolean) => void;
  /** After every row changed. */
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const ids = { field: useId(), value: useId() };
  const bulk = useBulkUpdateRows(workspaceId, list, invalidate);
  const [name, setName] = useState(fields[0]?.name ?? "");
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkUpdateResult | null>(null);
  const field = fields.find((entry) => entry.name === name);
  const wantsMembers = fields.some((entry) => entry.kind === "member");
  const members = useGetActiveWorkspaceUsers(wantsMembers ? workspaceId : "");
  const ready = field ? value !== null || field.clearable === true : false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!field || !ready) return;
    setError(null);
    try {
      const answer = await bulk.mutateAsync({
        field: field.name,
        value: value || null,
        ids: rows.map((row) => row.id),
      });
      if (answer.failed === 0) {
        toast.success(
          t("records:listTools.bulkDone", { count: answer.updated }),
        );
        onOpenChange(false);
        onDone?.();
        return;
      }
      setResult(answer);
    } catch (caught) {
      setError(errorText(caught, t("records:listTools.bulkFailed")));
    }
  };

  const labelOf = (id: string) =>
    rows.find((row) => row.id === id)?.label ?? id;
  const failures = result?.results.filter((row) => !row.ok) ?? [];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {t("records:listTools.bulkResultTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("records:listTools.bulkResult", {
                  updated: result.updated,
                  failed: result.failed,
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <ul
                className="divide-y divide-border/50 rounded-md border border-border/60 text-sm"
                aria-label={t("records:listTools.bulkNotChanged")}
              >
                {failures.map((row) => (
                  <li key={row.id} className="flex items-start gap-2 px-3 py-2">
                    <CircleAlert
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-destructive"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {labelOf(row.id)}
                      </span>
                      <span className="block break-words text-muted-foreground text-xs">
                        {row.message}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </DialogPanel>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>
                {t("records:listTools.close")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("records:listTools.bulkTitle")}</DialogTitle>
              <DialogDescription>
                {t("records:listTools.bulkDescription", { count: rows.length })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={ids.field}>
                  {t("records:listTools.bulkField")}
                </Label>
                <OptionSelect
                  id={ids.field}
                  value={name}
                  onChange={(next) => {
                    setName(next ?? "");
                    setValue(null);
                  }}
                  options={fields.map((entry) => ({
                    value: entry.name,
                    label: entry.label,
                  }))}
                />
              </div>
              {field && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.value}>
                    {t("records:listTools.bulkValue")}
                  </Label>
                  {field.kind === "day" ? (
                    <Input
                      id={ids.value}
                      type="date"
                      value={value ?? ""}
                      onChange={(event) => setValue(event.target.value || null)}
                    />
                  ) : (
                    <OptionSelect
                      id={ids.value}
                      value={value}
                      onChange={setValue}
                      noneLabel={
                        field.clearable
                          ? t("records:listTools.bulkClear")
                          : t("records:listTools.bulkChoose")
                      }
                      options={
                        field.kind === "member"
                          ? (members.data?.members ?? []).map((member) => ({
                              value: member.userId,
                              label: member.user?.name ?? member.userId,
                            }))
                          : (field.options ?? [])
                      }
                    />
                  )}
                  {field.clearable && value === null && (
                    <p className="text-muted-foreground text-xs">
                      {t("records:listTools.bulkClearHint")}
                    </p>
                  )}
                </div>
              )}
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
              >
                {t("records:listTools.cancel")}
              </Button>
              <Button type="submit" loading={bulk.isPending} disabled={!ready}>
                {t("records:listTools.bulkApply", { count: rows.length })}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
