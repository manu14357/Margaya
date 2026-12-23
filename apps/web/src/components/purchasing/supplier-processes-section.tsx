import { Pencil, Plus, Trash2, Truck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  OptionSelect,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { plain, useOrderError } from "@/components/production/order-ui";
import { formatAmount } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SupplierProcess } from "@/fetchers/production/extras";
import {
  useRemoveSupplierProcess,
  useSetSupplierProcess,
} from "@/hooks/mutations/production/use-extras-mutations";
import { useItemMethodOptions } from "@/hooks/queries/item-method/use-item-methods";
import { useSupplierProcesses } from "@/hooks/queries/production/use-extras";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

// The outside work a supplier does (plating, heat treatment…), with a
// price per piece, a minimum charge and lead time. An outside operation is
// sent to one of these suppliers; prices show only to who may see them.

const MONEY = /^\d{1,12}(\.\d{1,6})?$/;
/** A price as the field shows it: none is empty, not "0". */
const shownPrice = (value: string | null | undefined) =>
  value && Number(value) > 0 ? plain(value) : "";

export function SupplierProcessesSection({
  workspaceId,
  supplierId,
  canEdit,
}: {
  workspaceId: string;
  supplierId: string;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const explain = useOrderError();
  const list = useSupplierProcesses(workspaceId, supplierId);
  const remove = useRemoveSupplierProcess(workspaceId, supplierId);
  const [editing, setEditing] = useState<SupplierProcess | "new" | null>(null);
  const [removing, setRemoving] = useState<SupplierProcess | null>(null);
  const rows = list.data?.processes ?? [];
  if (!list.data) return null;
  return (
    <RecordSection
      id="supplier-processes-heading"
      title={t("purchasing:supplierProcesses.title")}
      actions={
        canEdit && (
          <Button size="xs" variant="outline" onClick={() => setEditing("new")}>
            <Plus aria-hidden className="size-3" />
            {t("purchasing:supplierProcesses.add")}
          </Button>
        )
      }
    >
      {rows.length === 0 ? (
        <SectionEmpty>{t("purchasing:supplierProcesses.empty")}</SectionEmpty>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border text-sm">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Truck
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="font-medium">{row.processName}</span>
                <span className="text-muted-foreground">
                  {[
                    row.unitPrice !== null &&
                      Number(row.unitPrice) > 0 &&
                      t("purchasing:supplierProcesses.price", {
                        price: formatAmount(
                          row.unitPrice,
                          row.currency,
                          i18n.language,
                          6,
                        ),
                      }),
                    row.minimumPrice !== null &&
                      Number(row.minimumPrice) > 0 &&
                      t("purchasing:supplierProcesses.minimum", {
                        price: formatAmount(
                          row.minimumPrice,
                          row.currency,
                          i18n.language,
                        ),
                      }),
                    row.leadDays > 0 &&
                      t("purchasing:supplierProcesses.lead", {
                        count: row.leadDays,
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {canEdit && (
                <span className="flex gap-1">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("purchasing:supplierProcesses.edit", {
                      name: row.processName,
                    })}
                    onClick={() => setEditing(row)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("purchasing:supplierProcesses.remove", {
                      name: row.processName,
                    })}
                    onClick={() => setRemoving(row)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ProcessDialog
        workspaceId={workspaceId}
        supplierId={supplierId}
        state={editing}
        taken={rows.map((row) => row.processId)}
        onClose={() => setEditing(null)}
      />
      <ConfirmStep
        title={t("purchasing:supplierProcesses.removeTitle", {
          name: removing?.processName ?? "",
        })}
        description={t("purchasing:supplierProcesses.removeDescription")}
        action={t("purchasing:supplierProcesses.removeAction")}
        destructive
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.processId, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

function ProcessDialog({
  workspaceId,
  supplierId,
  state,
  taken,
  onClose,
}: {
  workspaceId: string;
  supplierId: string;
  state: SupplierProcess | "new" | null;
  taken: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const id = useId();
  const { canUpdatePurchaseOrders, canReadCosts } = useWorkspacePermission();
  const prices = canUpdatePurchaseOrders() || canReadCosts();
  const options = useItemMethodOptions(workspaceId, state === "new");
  const save = useSetSupplierProcess(workspaceId, supplierId);
  const [processId, setProcessId] = useState<string | null>(null);
  const [unitPrice, setUnitPrice] = useState("");
  const [minimumPrice, setMinimumPrice] = useState("");
  const [leadDays, setLeadDays] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!state) return;
    setError(null);
    const row = state === "new" ? null : state;
    setProcessId(row?.processId ?? null);
    setUnitPrice(shownPrice(row?.unitPrice));
    setMinimumPrice(shownPrice(row?.minimumPrice));
    setLeadDays(row?.leadDays ? String(row.leadDays) : "");
  }, [state]);
  const outside = (options.data?.processes ?? []).filter(
    (one) => one.type === "outside" && !taken.includes(one.id),
  );
  // Emptied is no price, not "leave it as it was".
  const price = typedDecimal(unitPrice) || "0";
  const minimum = typedDecimal(minimumPrice) || "0";
  const ready =
    Boolean(processId) &&
    MONEY.test(price) &&
    MONEY.test(minimum) &&
    (!leadDays || /^\d{1,4}$/.test(leadDays));
  return (
    <FormDialog
      open={state !== null}
      onOpenChange={(next) => !next && onClose()}
      title={
        state === "new"
          ? t("purchasing:supplierProcesses.addTitle")
          : t("purchasing:supplierProcesses.editTitle", {
              name: state?.processName ?? "",
            })
      }
      description={t("purchasing:supplierProcesses.description")}
      submitLabel={t("purchasing:supplierProcesses.save")}
      submitDisabled={!ready}
      pending={save.isPending}
      error={error}
      onSubmit={() => {
        if (!processId) return;
        setError(null);
        save.mutate(
          {
            processId,
            ...(prices && { unitPrice: price, minimumPrice: minimum }),
            leadDays: Number(leadDays || "0"),
          },
          {
            onSuccess: onClose,
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      {state === "new" && (
        <FormField
          id={`${id}-process`}
          label={t("purchasing:supplierProcesses.process")}
          hint={
            outside.length === 0 && options.data
              ? t("purchasing:supplierProcesses.noProcesses")
              : undefined
          }
        >
          <OptionSelect
            id={`${id}-process`}
            value={processId}
            onChange={setProcessId}
            noneLabel={t("purchasing:supplierProcesses.chooseProcess")}
            options={outside.map((one) => ({ value: one.id, label: one.name }))}
          />
        </FormField>
      )}
      {prices && (
        <>
          <FormField
            id={`${id}-price`}
            label={t("purchasing:supplierProcesses.unitPrice")}
          >
            <Input
              id={`${id}-price`}
              inputMode="decimal"
              value={unitPrice}
              onChange={(event) => setUnitPrice(event.target.value.trim())}
            />
          </FormField>
          <FormField
            id={`${id}-minimum`}
            label={t("purchasing:supplierProcesses.minimumPrice")}
          >
            <Input
              id={`${id}-minimum`}
              inputMode="decimal"
              value={minimumPrice}
              onChange={(event) => setMinimumPrice(event.target.value.trim())}
            />
          </FormField>
        </>
      )}
      <FormField
        id={`${id}-lead`}
        label={t("purchasing:supplierProcesses.leadDays")}
      >
        <Input
          id={`${id}-lead`}
          inputMode="numeric"
          value={leadDays}
          onChange={(event) => setLeadDays(event.target.value.trim())}
        />
      </FormField>
    </FormDialog>
  );
}
