import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import type { FinanceSettingsInput } from "@/fetchers/finance/bills";
import { useSaveFinanceSettings } from "@/hooks/mutations/finance/use-bill-mutations";
import { useFinanceSettings } from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { trimZeros } from "../quote-ui";
import { SavedInput } from "../settings-tab";

const PERCENT = /^\d{1,3}(\.\d{1,3})?$/;

/**
 * Purchasing → Settings → Bill matching: how far a bill may stray from its
 * orders and receipts before it is a mismatch. Only admins change it.
 */
export function BillMatchSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const baseId = useId();
  const settings = useFinanceSettings(workspaceId);
  const save = useSaveFinanceSettings(workspaceId);
  // workspace:manage_settings alone (the capability is named for webhooks).
  const { canManageWebhooks } = useWorkspacePermission();
  const mayEdit = canManageWebhooks();

  const commit = (input: FinanceSettingsInput) =>
    save.mutate(input, {
      onSuccess: () => toast.success(t("purchasing:settings.saved")),
      onError: (caught) =>
        toast.error(errorText(caught, t("purchasing:settings.saveError"))),
    });

  const field = (
    key: "billPriceTolerancePct" | "billQuantityTolerancePct",
    label: string,
    hint: string,
  ) => {
    const value = trimZeros(settings.data?.[key] ?? "0");
    return (
      <SettingsRow
        label={label}
        description={hint}
        htmlFor={`${baseId}-${key}`}
      >
        {mayEdit ? (
          <SavedInput
            id={`${baseId}-${key}`}
            value={value}
            unit="%"
            disabled={save.isPending}
            valid={(text) => PERCENT.test(text) && Number(text) <= 100}
            error={t("purchasing:settings.billMatch.range")}
            onSave={(text) => commit({ [key]: text })}
          />
        ) : (
          <span id={`${baseId}-${key}`} className="text-sm tabular-nums">
            {value} %
          </span>
        )}
      </SettingsRow>
    );
  };

  return (
    <SettingsSection
      title={t("purchasing:settings.billMatch.title")}
      description={t("purchasing:settings.billMatch.description")}
    >
      {settings.isPending ? (
        <RowsSkeleton rows={2} />
      ) : settings.isError ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsGroup>
          {field(
            "billPriceTolerancePct",
            t("purchasing:settings.billMatch.price"),
            t("purchasing:settings.billMatch.priceHint"),
          )}
          {field(
            "billQuantityTolerancePct",
            t("purchasing:settings.billMatch.quantity"),
            t("purchasing:settings.billMatch.quantityHint"),
          )}
          {!mayEdit && (
            <SettingsGroupMessage>
              {t("purchasing:settings.billMatch.adminsOnly")}
            </SettingsGroupMessage>
          )}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
