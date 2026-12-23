import { Percent, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  errorText,
  ListRowStatic,
  ListRows,
  LoadError,
  MetaLine,
  RowMenu,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import type { PricingRule } from "@/fetchers/finance/pricing";
import { usePricingRuleMutations } from "@/hooks/mutations/finance/use-pricing-mutations";
import { usePricingRules } from "@/hooks/queries/finance/use-pricing-rules";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { PriceListMarks, useValidity } from "./price-list-ui";
import { PricingRuleDialog } from "./pricing-rule-dialog";

/**
 * Sales → Prices, under the price lists: the rules that change what a list
 * gives. Nothing at all for a role that may not read them.
 */
export function PricingRulesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { canReadPricingRules, canUpdatePricingRules } =
    useWorkspacePermission();
  const mayRead = canReadPricingRules();
  const mayEdit = canUpdatePricingRules();
  const rules = usePricingRules(workspaceId, mayRead);
  const { update, remove } = usePricingRuleMutations(workspaceId);
  const [form, setForm] = useState<{ rule: PricingRule | null } | null>(null);
  const [deleting, setDeleting] = useState<PricingRule | null>(null);
  if (!mayRead) return null;

  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("sales:pricingRules.saveError")));
  const rows = rules.data ?? [];
  return (
    <section aria-labelledby="pricing-rules-heading" className="mt-8 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-border/50 border-b px-3 pb-3 sm:px-4">
        <div className="min-w-0 max-w-2xl space-y-0.5">
          <h2 id="pricing-rules-heading" className="font-semibold text-sm">
            {t("sales:pricingRules.title")}
          </h2>
          <p className="text-muted-foreground text-xs">
            {t("sales:pricingRules.description")}
          </p>
        </div>
        {mayEdit && (
          <Button
            size="xs"
            variant="outline"
            data-tip="sales.pricingRules"
            onClick={() => setForm({ rule: null })}
          >
            <Plus aria-hidden />
            {t("sales:pricingRules.add")}
          </Button>
        )}
      </div>
      {rules.isPending ? (
        <RowsSkeleton rows={2} />
      ) : rules.isError ? (
        <LoadError onRetry={() => void rules.refetch()} />
      ) : rows.length === 0 ? (
        <p className="flex items-center gap-2 px-3 py-6 text-muted-foreground text-sm sm:px-4">
          <Percent aria-hidden className="size-4 shrink-0" />
          {t("sales:pricingRules.empty")}
        </p>
      ) : (
        <ListRows label={t("sales:pricingRules.title")}>
          {rows.map((rule) => (
            <li key={rule.id}>
              <RuleRow
                rule={rule}
                actions={
                  mayEdit && (
                    <RowMenu
                      label={t("sales:pricingRules.actionsFor", {
                        name: rule.name,
                      })}
                      active={rule.active}
                      onEdit={() => setForm({ rule })}
                      onToggle={() =>
                        update.mutate(
                          {
                            pricingRuleId: rule.id,
                            input: { active: !rule.active },
                          },
                          { onError: failed },
                        )
                      }
                      onDelete={() => setDeleting(rule)}
                    />
                  )
                }
              />
            </li>
          ))}
        </ListRows>
      )}
      {form && (
        <PricingRuleDialog
          key={form.rule?.id ?? "new"}
          workspaceId={workspaceId}
          rule={form.rule}
          open
          onOpenChange={(open) => !open && setForm(null)}
        />
      )}
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("sales:pricingRules.deleteHint")}
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(t("sales:pricingRules.deleted"));
              setDeleting(null);
            },
            onError: failed,
          })
        }
      />
    </section>
  );
}

function RuleRow({ rule, actions }: { rule: PricingRule; actions: ReactNode }) {
  const { t, i18n } = useTranslation();
  const validity = useValidity();
  return (
    <ListRowStatic
      title={rule.name}
      muted={!rule.active}
      actions={actions}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              rule.customer?.name ??
                (rule.customerType
                  ? t("sales:pricingRules.forType", {
                      type: rule.customerType,
                    })
                  : t("sales:pricingRules.forEveryone")),
              rule.item
                ? rule.item.number || rule.item.name
                : (rule.itemCategory?.name ?? t("sales:pricingRules.allItems")),
              rule.minQuantity &&
                t("sales:pricingRules.fromQuantity", {
                  quantity: formatQuantity(rule.minQuantity, i18n.language),
                }),
              validity(rule),
              rule.priority !== 0 &&
                t("sales:pricingRules.priorityOf", { priority: rule.priority }),
            ]}
          />
          <span className="font-medium text-sm tabular-nums">
            {rule.kind === "price" ? (
              <SalesMoney
                value={rule.unitPrice}
                currency={rule.currency ?? ""}
                decimals={6}
              />
            ) : (
              t("sales:pricingRules.percentOff", {
                percent: trimZeros(rule.discountPercent),
              })
            )}
          </span>
          <PriceListMarks list={{ isDefault: false, ...rule }} />
        </>
      }
    />
  );
}
