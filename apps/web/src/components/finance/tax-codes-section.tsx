import { Percent, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  OptionSelect,
  RowMenu,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TaxCodeRow } from "@/fetchers/finance/tax-codes";
import {
  useCreateTaxCode,
  useDeleteTaxCode,
  useTaxCodes,
  useUpdateTaxCode,
} from "@/hooks/queries/finance/use-tax-codes";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type AppliesTo = TaxCodeRow["appliesTo"];
const PERCENT = /^\d{1,3}(\.\d{1,3})?$/;

/** A typed rate the API takes, from 0 to 100; null when it isn't one. */
export function readRate(value: string): string | null {
  const rate = typedDecimal(value);
  return PERCENT.test(rate) && Number(rate) <= 100 ? rate : null;
}

/**
 * The workspace's tax codes: one list, shown in Sales and in Purchasing
 * settings. A code on documents can't be deleted; turned off, new lines no
 * longer offer it. Only admins change them.
 */
export function TaxCodesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const codes = useTaxCodes(workspaceId);
  const update = useUpdateTaxCode(workspaceId);
  const remove = useDeleteTaxCode(workspaceId);
  // workspace:manage_settings alone (the capability is named for webhooks).
  const { canManageWebhooks } = useWorkspacePermission();
  const mayEdit = canManageWebhooks();
  const [editing, setEditing] = useState<TaxCodeRow | "new" | null>(null);
  const [removing, setRemoving] = useState<TaxCodeRow | null>(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("sales:taxCodes.saveError")));

  const sides: Record<AppliesTo, string> = {
    both: t("sales:taxCodes.appliesTo.both"),
    sales: t("sales:taxCodes.appliesTo.sales"),
    purchase: t("sales:taxCodes.appliesTo.purchase"),
  };
  const add = mayEdit && (
    <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      {t("sales:taxCodes.add")}
    </Button>
  );

  return (
    <SettingsSection
      title={t("sales:taxCodes.title")}
      description={t("sales:taxCodes.description")}
    >
      {codes.isPending ? (
        <RowsSkeleton rows={2} />
      ) : codes.isError ? (
        <LoadError onRetry={() => void codes.refetch()} />
      ) : codes.data.length === 0 ? (
        <SettingsEmptyState
          icon={<Percent aria-hidden />}
          title={t("sales:taxCodes.emptyTitle")}
          description={
            mayEdit
              ? t("sales:taxCodes.emptyDescription")
              : t("sales:taxCodes.adminsOnly")
          }
          action={add || undefined}
        />
      ) : (
        <>
          <SettingsGroup>
            <ul className="divide-y divide-border/60">
              {codes.data.map((row) => (
                <li
                  key={row.id}
                  className="flex min-h-12 items-center gap-3 px-4 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm",
                        !row.active && "text-muted-foreground",
                      )}
                    >
                      <span className="break-all font-medium font-mono text-xs">
                        {row.code}
                      </span>
                      <span className="min-w-0 break-words">{row.name}</span>
                      {!row.active && (
                        <Badge variant="outline" size="sm">
                          {t("sales:taxCodes.off")}
                        </Badge>
                      )}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {sides[row.appliesTo]}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm tabular-nums">
                    {t("sales:taxCodes.rate", {
                      rate: trimZeros(row.ratePercent),
                    })}
                  </span>
                  {mayEdit && (
                    <RowMenu
                      label={t("sales:taxCodes.actionsFor", { code: row.code })}
                      active={row.active}
                      onEdit={() => setEditing(row)}
                      onToggle={() =>
                        update.mutate(
                          { taxCodeId: row.id, patch: { active: !row.active } },
                          { onError: failed },
                        )
                      }
                      onDelete={() => setRemoving(row)}
                    />
                  )}
                </li>
              ))}
            </ul>
            {!mayEdit && (
              <SettingsGroupMessage>
                {t("sales:taxCodes.adminsOnly")}
              </SettingsGroupMessage>
            )}
          </SettingsGroup>
          {add}
        </>
      )}
      {editing && (
        <TaxCodeDialog
          key={editing === "new" ? "new" : editing.id}
          workspaceId={workspaceId}
          code={editing === "new" ? null : editing}
          sides={sides}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.code ?? ""}
        description={t("sales:taxCodes.deleteDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => {
              setRemoving(null);
              failed(caught);
            },
          })
        }
      />
    </SettingsSection>
  );
}

function TaxCodeDialog({
  workspaceId,
  code,
  sides,
  onClose,
}: {
  workspaceId: string;
  /** Null: a new one. */
  code: TaxCodeRow | null;
  sides: Record<AppliesTo, string>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const create = useCreateTaxCode(workspaceId);
  const update = useUpdateTaxCode(workspaceId);
  const [draft, setDraft] = useState({
    code: code?.code ?? "",
    name: code?.name ?? "",
    rate: code ? trimZeros(code.ratePercent) : "",
    appliesTo: code?.appliesTo ?? ("both" as AppliesTo),
  });
  const [error, setError] = useState<string | null>(null);
  const rate = readRate(draft.rate);
  const ready = Boolean(draft.code.trim() && draft.name.trim() && rate);

  const submit = () => {
    if (!rate) return;
    setError(null);
    const input = {
      code: draft.code.trim(),
      name: draft.name.trim(),
      ratePercent: rate,
      appliesTo: draft.appliesTo,
    };
    const done = {
      onSuccess: () => {
        toast.success(t("sales:taxCodes.saved"));
        onClose();
      },
      onError: (caught: unknown) =>
        setError(errorText(caught, t("sales:taxCodes.saveError"))),
    };
    if (code) update.mutate({ taxCodeId: code.id, patch: input }, done);
    else create.mutate(input, done);
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        code ? t("sales:taxCodes.editTitle") : t("sales:taxCodes.newTitle")
      }
      submitLabel={code ? t("sales:taxCodes.save") : t("sales:taxCodes.add")}
      submitDisabled={!ready}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("code")}
          label={t("sales:taxCodes.code")}
          hint={t("sales:taxCodes.codeHint")}
        >
          <Input
            id={id("code")}
            value={draft.code}
            maxLength={32}
            autoComplete="off"
            onChange={(event) =>
              setDraft({ ...draft, code: event.target.value })
            }
          />
        </FormField>
        <FormField
          id={id("rate")}
          label={t("sales:taxCodes.ratePercent")}
          hint={code ? t("sales:taxCodes.rateHint") : undefined}
        >
          <Input
            id={id("rate")}
            inputMode="decimal"
            autoComplete="off"
            maxLength={7}
            value={draft.rate}
            aria-invalid={(draft.rate !== "" && !rate) || undefined}
            onChange={(event) =>
              setDraft({ ...draft, rate: event.target.value })
            }
          />
        </FormField>
      </div>
      <FormField id={id("name")} label={t("sales:taxCodes.name")}>
        <Input
          id={id("name")}
          value={draft.name}
          maxLength={120}
          autoComplete="off"
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </FormField>
      <FormField id={id("side")} label={t("sales:taxCodes.usedOn")}>
        <OptionSelect
          id={id("side")}
          value={draft.appliesTo}
          options={(["both", "sales", "purchase"] as const).map((value) => ({
            value,
            label: sides[value],
          }))}
          onChange={(value) =>
            setDraft({ ...draft, appliesTo: (value ?? "both") as AppliesTo })
          }
        />
      </FormField>
    </FormDialog>
  );
}
