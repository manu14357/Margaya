import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useGroups } from "@/hooks/queries/workspace-group/use-groups";

/**
 * Picks workspace groups by ticking them: approvers of a policy, or who
 * hears about a module's events. Saved groups that the list no longer has
 * (none yet loaded, or deleted since) still show, so they can be unticked.
 */
export function GroupChecklist({
  workspaceId,
  value,
  chosen = [],
  max,
  legend,
  hint,
  disabled = false,
  onChange,
}: {
  workspaceId: string;
  value: readonly string[];
  /** The saved groups' names. */
  chosen?: readonly { id: string; name: string }[];
  max: number;
  legend: string;
  hint?: string;
  disabled?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const query = useGroups(workspaceId);
  const rows = useMemo(() => {
    const listed = (query.data ?? []).map((group) => ({
      id: group.id,
      name: group.name,
      count: group.memberIds.length as number | null,
    }));
    const known = new Set(listed.map(({ id }) => id));
    return [
      ...listed,
      ...chosen
        .filter(({ id }) => !known.has(id))
        .map((one) => ({ ...one, count: null })),
    ];
  }, [query.data, chosen]);

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium text-sm">{legend}</legend>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      {query.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError && rows.length === 0 ? (
        <p role="alert" className="text-destructive text-sm">
          {t("groupPicker.loadError")}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("groupPicker.none")}</p>
      ) : (
        <ul className="max-h-40 overflow-y-auto rounded-md border border-border p-1">
          {rows.map((row) => {
            const id = `${base}-${row.id}`;
            const checked = value.includes(row.id);
            return (
              <li key={row.id}>
                <label
                  htmlFor={id}
                  className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded px-2 py-1 hover:bg-accent/60 pointer-coarse:min-h-11"
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    disabled={disabled || (!checked && value.length >= max)}
                    onCheckedChange={(next) =>
                      onChange(
                        next
                          ? [
                              ...value.filter((other) => other !== row.id),
                              row.id,
                            ]
                          : value.filter((other) => other !== row.id),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {row.name}
                  </span>
                  {row.count !== null && (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {t("groupPicker.people", { count: row.count })}
                    </span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
