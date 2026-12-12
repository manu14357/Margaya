import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CustomerTypeInput,
  useCustomerError,
} from "@/components/customers/customer-ui";
import { formatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type {
  PriceBreak,
  PriceListSummary,
} from "@/fetchers/customers/price-lists";
import { usePriceListMutations } from "@/hooks/mutations/customers/use-price-list-mutations";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { usePriceLists } from "@/hooks/queries/customers/use-price-lists";
import { SalesMoney } from "./money";
import { localToday } from "./pipeline-ui";

export const PRICE_LIST_RECORD = "price_list";

type ListFacts = Pick<
  PriceListSummary,
  "isDefault" | "active" | "validFrom" | "validTo"
>;

/** Standard, off, or not valid today; nothing for a list that just works. */
export function PriceListMarks({ list }: { list: ListFacts }) {
  const { t } = useTranslation();
  const today = localToday();
  return (
    <>
      {list.isDefault && (
        <Badge variant="outline">{t("sales:prices.standard")}</Badge>
      )}
      {!list.active && (
        <Badge variant="secondary">{t("sales:prices.off")}</Badge>
      )}
      {list.active && list.validFrom && list.validFrom > today && (
        <Badge variant="info">{t("sales:prices.later")}</Badge>
      )}
      {list.active && list.validTo && list.validTo < today && (
        <Badge variant="warning">{t("sales:prices.ended")}</Badge>
      )}
    </>
  );
}

/** "Jan 1, 2027 to Dec 31, 2027", or null for always. */
export function useValidity() {
  const { t } = useTranslation();
  const day = useDay();
  return (list: Pick<ListFacts, "validFrom" | "validTo">) => {
    if (list.validFrom && list.validTo) {
      return t("sales:prices.validBetween", {
        from: day(list.validFrom),
        to: day(list.validTo),
      });
    }
    if (list.validFrom) {
      return t("sales:prices.validFrom", { from: day(list.validFrom) });
    }
    return list.validTo
      ? t("sales:prices.validTo", { to: day(list.validTo) })
      : null;
  };
}

/** "$12.00, from 100: $10.50". */
export function PriceBreaks({
  breaks,
  currency,
}: {
  breaks: readonly PriceBreak[];
  currency: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {breaks.map((price) => (
        <span key={price.minQuantity} className="tabular-nums">
          {(breaks.length > 1 || price.minQuantity !== "1") && (
            <span className="text-muted-foreground">
              {t("sales:prices.from", {
                quantity: formatQuantity(price.minQuantity, i18n.language),
              })}{" "}
            </span>
          )}
          <SalesMoney
            value={price.unitPrice}
            currency={currency}
            decimals={6}
          />
        </span>
      ))}
    </span>
  );
}

type Draft = {
  name: string;
  currency: string;
  customerType: string;
  validFrom: string;
  validTo: string;
  copyFromId: string | null;
};

/** A new price list, or the name, customers and dates of one. */
export function PriceListDialog({
  workspaceId,
  list,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  list?: Omit<PriceListSummary, "updatedAt">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (priceListId: string) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const profile = useCompanyProfile(workspaceId, open && !list);
  const others = usePriceLists(workspaceId, open && !list);
  const { create, update } = usePriceListMutations(workspaceId);
  const [draft, setDraft] = useState<Draft>(() => draftOf(list));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(list));
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const currency = (
    draft.currency ||
    profile.data?.currency ||
    ""
  ).toUpperCase();
  // Prices are copied, never converted.
  const sources = (others.data?.priceLists ?? []).filter(
    (other) => other.currency === currency,
  );

  const submit = () => {
    setError(null);
    const fields = {
      name: draft.name.trim(),
      ...(list?.isDefault
        ? {}
        : {
            customerType: orNull(draft.customerType),
            validFrom: draft.validFrom || null,
            validTo: draft.validTo || null,
          }),
    };
    const onError = (caught: unknown) => setError(explain(caught));
    if (list) {
      update.mutate(
        { priceListId: list.id, input: fields },
        { onSuccess: () => onOpenChange(false), onError },
      );
      return;
    }
    create.mutate(
      {
        ...fields,
        currency,
        ...(draft.copyFromId &&
        sources.some((source) => source.id === draft.copyFromId)
          ? { copyFromId: draft.copyFromId }
          : {}),
      },
      {
        onSuccess: (made) => {
          onOpenChange(false);
          onSaved?.(made.id);
        },
        onError,
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        list
          ? t("sales:prices.form.editTitle")
          : t("sales:prices.form.newTitle")
      }
      description={
        list?.isDefault
          ? t("sales:prices.form.standardHint")
          : t("sales:prices.form.hint")
      }
      submitLabel={
        list ? t("customers:form.save") : t("sales:prices.form.create")
      }
      submitDisabled={!draft.name.trim()}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField id={id("name")} label={t("sales:prices.form.name")}>
        <Input
          id={id("name")}
          required
          autoFocus
          maxLength={120}
          autoComplete="off"
          placeholder={t("sales:prices.form.nameExample")}
          value={draft.name}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormField>
      {!list?.isDefault && (
        <>
          <FormField
            id={id("type")}
            label={t("sales:prices.form.type")}
            hint={t("sales:prices.form.typeHint")}
          >
            <CustomerTypeInput
              id={id("type")}
              workspaceId={workspaceId}
              value={draft.customerType}
              placeholder={t("customers:form.typeExample")}
              onChange={(value) => set("customerType", value)}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id={id("from")} label={t("sales:prices.form.validFrom")}>
              <Input
                id={id("from")}
                type="date"
                max={draft.validTo || undefined}
                value={draft.validFrom}
                onChange={(event) => set("validFrom", event.target.value)}
              />
            </FormField>
            <FormField id={id("to")} label={t("sales:prices.form.validTo")}>
              <Input
                id={id("to")}
                type="date"
                min={draft.validFrom || undefined}
                value={draft.validTo}
                onChange={(event) => set("validTo", event.target.value)}
              />
            </FormField>
            {!list && (
              <FormField
                id={id("currency")}
                label={t("customers:fields.currency")}
              >
                <Input
                  id={id("currency")}
                  className="uppercase"
                  maxLength={3}
                  autoComplete="off"
                  placeholder={profile.data?.currency}
                  value={draft.currency}
                  onChange={(event) =>
                    set("currency", event.target.value.trim())
                  }
                />
              </FormField>
            )}
            {!list && sources.length > 0 && (
              <FormField id={id("copy")} label={t("sales:prices.form.copy")}>
                <OptionSelect
                  id={id("copy")}
                  value={draft.copyFromId}
                  noneLabel={t("sales:prices.form.copyNothing")}
                  options={sources.map((source) => ({
                    value: source.id,
                    label: source.name,
                  }))}
                  onChange={(value) => set("copyFromId", value)}
                />
              </FormField>
            )}
          </div>
        </>
      )}
    </FormDialog>
  );
}

function draftOf(list?: {
  name: string;
  currency: string;
  customerType: string | null;
  validFrom: string | null;
  validTo: string | null;
}): Draft {
  return {
    name: list?.name ?? "",
    currency: list?.currency ?? "",
    customerType: list?.customerType ?? "",
    validFrom: list?.validFrom ?? "",
    validTo: list?.validTo ?? "",
    copyFromId: null,
  };
}
