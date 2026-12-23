import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useUpdateCostingSettings } from "@/hooks/mutations/costing/use-costing-mutations";
import {
  useCostingLockPreview,
  useCostingSettings,
} from "@/hooks/queries/costing/use-costing";
import type { AppSettingsSectionProps } from "@/lib/app-settings-registry";
import { todayIso } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { AccountCodesSection } from "./account-codes-section";
import { FinanceSettingsSection } from "./finance-settings-section";
import { lockWarningText } from "./lock-warning-text";
import { useCostDate } from "./use-cost-date";

/**
 * Costing → Settings (and the module's Settings in Customize sidebar): the currency (fixed once a cost exists), whether
 * new time starts billable, and the lock date. Moving the lock date forward
 * shows what it freezes and asks to acknowledge its warnings first.
 */
export function CostingSettingsSection({
  workspaceId,
  canManage,
  showTitle = true,
}: AppSettingsSectionProps) {
  const { t } = useTranslation();
  // A lock date stands alone in a sentence: always with its year.
  const { fullDay: day } = useCostDate();
  const settings = useCostingSettings(workspaceId);
  const heading = showTitle ? (
    t("costing:settings.title")
  ) : (
    <span className="sr-only">{t("costing:settings.title")}</span>
  );
  const save = useUpdateCostingSettings(workspaceId);
  const preflight = usePreflight();
  const [currency, setCurrency] = useState<string | null>(null);
  const [lockDate, setLockDate] = useState<string | null>(null);
  const currentLock = settings.data?.lockDate ?? "";
  const nextLock = lockDate ?? currentLock;
  const movesForward = Boolean(nextLock) && nextLock > currentLock;
  const preview = useCostingLockPreview(
    workspaceId,
    movesForward ? nextLock : null,
    canManage,
  );

  const failed = (failure: Error) => {
    if (failure instanceof HttpError && failure.status === 409) {
      // Warnings: the preflight dialog shows them. A locked currency is text.
      if (!failure.message.trim().startsWith("{")) toast.error(failure.message);
      return;
    }
    toast.error(
      failure instanceof HttpError && failure.message
        ? failure.message
        : t("costing:settings.saveError"),
    );
  };

  if (settings.isPending) {
    return (
      <SettingsSection title={heading}>
        <SettingsGroup>
          <div className="space-y-2 px-4 py-3">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  if (settings.isError) {
    const off =
      settings.error instanceof HttpError && settings.error.status === 403;
    return (
      <SettingsSection title={heading}>
        <SettingsGroup>
          <SettingsGroupMessage tone={off ? "muted" : "error"}>
            {off
              ? t("costing:settings.turnOnFirst")
              : t("costing:states.loadError")}{" "}
            {!off && (
              <Button
                variant="link"
                size="xs"
                onClick={() => settings.refetch()}
              >
                {t("costing:states.retry")}
              </Button>
            )}
          </SettingsGroupMessage>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  const data = settings.data;

  const saveCurrency = (event: FormEvent) => {
    event.preventDefault();
    const code = (currency ?? data.currency).trim().toUpperCase();
    save.mutate(
      { currency: code },
      {
        onSuccess: () => {
          setCurrency(null);
          toast.success(t("costing:settings.saved"));
        },
        onError: failed,
      },
    );
  };

  const saveLock = (value: string | null) =>
    void preflight
      .run((acknowledgedWarnings) =>
        save.mutateAsync(
          { lockDate: value, acknowledgedWarnings },
          {
            onSuccess: () => {
              setLockDate(null);
              toast.success(
                value
                  ? t("costing:settings.lockSaved", { date: day(value) })
                  : t("costing:settings.lockCleared"),
              );
            },
            onError: failed,
          },
        ),
      )
      .catch(() => undefined);

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title={heading}
        description={t("costing:settings.description")}
      >
        <SettingsGroup>
          <SettingsRow
            label={t("costing:settings.currency")}
            htmlFor="costing-currency"
            description={
              data.currencyLocked
                ? t("costing:settings.currencyLocked")
                : t("costing:settings.currencyHint")
            }
          >
            <form onSubmit={saveCurrency} className="flex items-center gap-2">
              <Input
                id="costing-currency"
                value={currency ?? data.currency}
                maxLength={3}
                disabled={!canManage || data.currencyLocked}
                onChange={(event) =>
                  setCurrency(event.target.value.toUpperCase())
                }
                className="w-20 font-mono uppercase"
                autoComplete="off"
                pattern="[A-Za-z]{3}"
              />
              {canManage &&
                !data.currencyLocked &&
                currency !== null &&
                currency !== data.currency && (
                  <Button type="submit" size="sm" loading={save.isPending}>
                    {t("costing:settings.save")}
                  </Button>
                )}
            </form>
          </SettingsRow>
          <SettingsRow
            label={t("costing:settings.defaultBillable")}
            htmlFor="costing-default-billable"
            description={t("costing:settings.defaultBillableHint")}
          >
            <Switch
              id="costing-default-billable"
              checked={data.defaultBillable}
              disabled={!canManage || save.isPending}
              onCheckedChange={(next) =>
                save.mutate(
                  { defaultBillable: next },
                  {
                    onSuccess: () => toast.success(t("costing:settings.saved")),
                    onError: failed,
                  },
                )
              }
            />
          </SettingsRow>
          <SettingsRow
            label={t("costing:settings.lockDate")}
            htmlFor="costing-lock-date"
            stacked
            description={
              data.lockDate
                ? t("costing:settings.lockDateCurrent", {
                    date: day(data.lockDate),
                  })
                : t("costing:settings.lockDateNone")
            }
            note={t("costing:settings.lockDateHint")}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="costing-lock-date"
                type="date"
                value={nextLock}
                max={todayIso()}
                disabled={!canManage}
                onChange={(event) => setLockDate(event.target.value)}
                className="w-44"
              />
              {canManage && nextLock !== currentLock && nextLock && (
                <Button
                  size="sm"
                  loading={save.isPending || preflight.pending}
                  onClick={() => saveLock(nextLock)}
                >
                  {t("costing:settings.lockSave")}
                </Button>
              )}
              {canManage && data.lockDate && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={save.isPending}
                  onClick={() => saveLock(null)}
                >
                  {t("costing:settings.lockClear")}
                </Button>
              )}
            </div>
            {movesForward && preview.data && (
              <p className="text-muted-foreground text-xs" aria-live="polite">
                {t("costing:settings.lockPreview", {
                  count: preview.data.costEntries,
                  date: day(nextLock),
                })}
              </p>
            )}
          </SettingsRow>
        </SettingsGroup>
        <PreflightDialog
          {...preflight.dialogProps}
          describe={(problem) => lockWarningText(t, problem)}
        />
      </SettingsSection>
      <AccountCodesSection
        workspaceId={workspaceId}
        canManage={canManage}
        codes={data.accountCodes}
      />
      <FinanceSettingsSection workspaceId={workspaceId} canManage={canManage} />
    </div>
  );
}
