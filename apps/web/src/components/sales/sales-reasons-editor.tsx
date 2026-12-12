import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerError } from "@/components/customers/customer-ui";
import {
  ConfirmDelete,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { SalesReason } from "@/fetchers/sales/setup";
import { useSalesReasonMutations } from "@/hooks/mutations/sales/use-sales-setup-mutations";
import { useSalesReasons } from "@/hooks/queries/sales/use-sales-setup";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const MAX_NAME = 200;
const ICON = "size-8 text-muted-foreground";

/**
 * The reasons people pick from: why a line is not quoted, or why a deal was
 * lost. One in use can't be deleted; turned off, it is no longer offered.
 */
export function SalesReasonsEditor({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: SalesReason["kind"];
}) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const reasons = useSalesReasons(workspaceId);
  const { create, update, remove } = useSalesReasonMutations(workspaceId);
  const [adding, setAdding] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<SalesReason | null>(null);
  const pending = create.isPending || update.isPending || remove.isPending;

  if (reasons.isPending) return <RowsSkeleton rows={2} />;
  if (reasons.isError) {
    return <LoadError onRetry={() => void reasons.refetch()} />;
  }
  const rows = reasons.data.reasons.filter((reason) => reason.kind === kind);
  const taken = (value: string, except?: string) =>
    rows.some(
      (reason) =>
        reason.id !== except &&
        reason.name.toLowerCase() === value.trim().toLowerCase(),
    );
  const failed = (caught: unknown) =>
    toast.error(explain(caught, t("sales:settings.saveError")));

  const add = () => {
    const next = adding.trim();
    if (!next || taken(next)) return;
    create.mutate(
      { kind, name: next },
      { onSuccess: () => setAdding(""), onError: failed },
    );
  };
  const rename = (reason: SalesReason) => {
    const next = name.trim();
    if (!next || taken(next, reason.id)) return;
    if (next === reason.name) {
      setRenaming(null);
      return;
    }
    update.mutate(
      { id: reason.id, input: { name: next } },
      { onSuccess: () => setRenaming(null), onError: failed },
    );
  };

  return (
    <div className="w-full space-y-2">
      {rows.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-md border border-border">
          {rows.map((reason) => (
            <li
              key={reason.id}
              className="flex min-h-10 items-center gap-1 px-2 py-1 pointer-coarse:min-h-11"
            >
              {renaming === reason.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    rename(reason);
                  }}
                >
                  <Input
                    autoFocus
                    size="sm"
                    value={name}
                    maxLength={MAX_NAME}
                    aria-label={t("sales:settings.reasons.nameOf", {
                      name: reason.name,
                    })}
                    aria-invalid={taken(name, reason.id) || undefined}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) =>
                      event.key === "Escape" && setRenaming(null)
                    }
                  />
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon-sm"
                    className={ICON}
                    disabled={pending || !name.trim() || taken(name, reason.id)}
                    aria-label={t("customers:form.save")}
                  >
                    <Check aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className={ICON}
                    aria-label={t("common:actions.cancel")}
                    onClick={() => setRenaming(null)}
                  >
                    <X aria-hidden />
                  </Button>
                </form>
              ) : (
                <>
                  <span
                    className={`min-w-0 flex-1 break-words px-1 text-sm ${
                      reason.active ? "" : "text-muted-foreground"
                    }`}
                  >
                    {reason.name}
                  </span>
                  <Switch
                    checked={reason.active}
                    disabled={pending}
                    aria-label={t("sales:settings.reasons.offered", {
                      name: reason.name,
                    })}
                    onCheckedChange={(active) =>
                      update.mutate(
                        { id: reason.id, input: { active } },
                        { onError: failed },
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={ICON}
                    disabled={pending}
                    aria-label={t("customers:actions.editNamed", {
                      name: reason.name,
                    })}
                    onClick={() => {
                      setName(reason.name);
                      setRenaming(reason.id);
                    }}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={ICON}
                    disabled={pending}
                    aria-label={t("customers:actions.removeNamed", {
                      name: reason.name,
                    })}
                    onClick={() => setRemoving(reason)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          className="sm:max-w-64"
          value={adding}
          maxLength={MAX_NAME}
          placeholder={
            kind === "lost"
              ? t("sales:settings.reasons.lostExample")
              : t("sales:settings.reasons.noQuoteExample")
          }
          aria-label={t("sales:settings.reasons.newName")}
          aria-invalid={(adding.trim() && taken(adding)) || undefined}
          onChange={(event) => setAdding(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={pending || !adding.trim() || taken(adding)}
        >
          <Plus aria-hidden />
          {t("sales:settings.reasons.add")}
        </Button>
      </form>
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("sales:settings.reasons.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => {
              setRemoving(null);
              // Used on a quote or a deal: it can only be turned off.
              if (caught instanceof HttpError && caught.status === 409) {
                toast.error(t("sales:settings.reasons.inUse"));
              } else failed(caught);
            },
          })
        }
      />
    </div>
  );
}
