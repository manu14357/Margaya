import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SavedInput } from "@/components/purchasing/settings-tab";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  ServiceSettings,
  ServiceSettingsPatch,
} from "@/fetchers/service/jobs";

export const MAX_RETURN_REASONS = 50;
const MAX_REASON = 120;

/** A percent from 0 to 100, up to two decimals. */
export const isFeePercent = (text: string) =>
  /^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100;

/** The reasons list with one more, or null when it is empty or there. */
export function withReason(reasons: readonly string[], typed: string) {
  const next = typed.trim();
  if (!next || next.length > MAX_REASON) return null;
  if (reasons.length >= MAX_RETURN_REASONS) return null;
  if (reasons.some((reason) => reason.toLowerCase() === next.toLowerCase())) {
    return null;
  }
  return [...reasons, next];
}

/** Service → Settings → Returns: the reasons lines offer, the restocking fee. */
export function ReturnSettingsSection({
  settings,
  saving,
  save,
}: {
  settings: ServiceSettings;
  saving: boolean;
  save: (patch: ServiceSettingsPatch) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const [typed, setTyped] = useState("");
  const reasons = settings.returnReasons;
  const added = withReason(reasons, typed);

  const add = () => {
    if (!added) return;
    save({ returnReasons: added });
    setTyped("");
  };

  return (
    <SettingsSection
      title={t("service:settings.returns.title")}
      description={t("service:settings.returns.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("service:settings.returns.restockFee")}
          description={t("service:settings.returns.restockFeeHint")}
          htmlFor={`${baseId}-fee`}
        >
          <SavedInput
            id={`${baseId}-fee`}
            value={settings.restockFeePercent}
            unit="%"
            disabled={saving}
            valid={isFeePercent}
            error={t("service:settings.returns.feeRange")}
            onSave={(text) => save({ restockFeePercent: text })}
          />
        </SettingsRow>
        <SettingsRow
          stacked
          label={t("service:settings.returns.reasons")}
          description={t("service:settings.returns.reasonsHint")}
          htmlFor={`${baseId}-reason`}
        >
          <div className="flex w-full flex-col gap-2">
            {reasons.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("service:settings.returns.noReasons")}
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {reasons.map((reason) => (
                  <li
                    key={reason}
                    className="flex min-w-0 items-center gap-1 rounded-md border bg-muted/40 py-0.5 ps-2 pe-0.5 text-sm"
                  >
                    <span className="min-w-0 break-words">{reason}</span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={saving}
                      aria-label={t("service:settings.returns.removeReason", {
                        reason,
                      })}
                      onClick={() =>
                        save({
                          returnReasons: reasons.filter(
                            (entry) => entry !== reason,
                          ),
                        })
                      }
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="flex w-full gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                add();
              }}
            >
              <Input
                id={`${baseId}-reason`}
                className="min-w-0 flex-1"
                maxLength={MAX_REASON}
                value={typed}
                placeholder={t("service:settings.returns.reasonPlaceholder")}
                disabled={saving || reasons.length >= MAX_RETURN_REASONS}
                onChange={(event) => setTyped(event.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={saving || !added}
              >
                <Plus aria-hidden />
                {t("service:settings.returns.addReason")}
              </Button>
            </form>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
