import { type AppKey, NOTICE_APPS } from "@margaya/apps";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";

/** What each module tells you about: one line under its switch. */
const HINT_KEYS: Partial<Record<AppKey, string>> = {
  quality: "settings:notificationsPage.modules.quality",
  maintenance: "settings:notificationsPage.modules.maintenance",
  inventory: "settings:notificationsPage.modules.inventory",
  purchasing: "settings:notificationsPage.modules.purchasing",
  lots: "settings:notificationsPage.modules.lots",
  production: "settings:notificationsPage.modules.production",
  sales: "settings:notificationsPage.modules.sales",
  service: "settings:notificationsPage.modules.service",
  scheduling: "settings:notificationsPage.modules.scheduling",
  people: "settings:notificationsPage.modules.people",
  training: "settings:notificationsPage.modules.training",
};

/**
 * One switch per module whose notices a person can turn off. `enabled` holds
 * the modules that are on in any of their workspaces; a muted one stays
 * listed, so it can always be turned back on. Without either, nothing shows.
 */
export function ModuleNoticeSwitches({
  enabled,
  muted,
  onChange,
}: {
  enabled: readonly AppKey[];
  muted: readonly AppKey[];
  onChange: (muted: AppKey[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const apps = NOTICE_APPS.filter(
    (key) => enabled.includes(key) || muted.includes(key),
  );
  if (apps.length === 0) return null;

  return (
    <fieldset className="flex min-w-0 flex-col gap-4 border-t pt-4">
      <legend className="contents">
        <span className="sr-only">
          {t("settings:notificationsPage.modules.title")}
        </span>
      </legend>
      <div className="space-y-0.5">
        <p aria-hidden className="font-medium text-sm">
          {t("settings:notificationsPage.modules.title")}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("settings:notificationsPage.modules.alwaysSent")}
        </p>
      </div>
      {apps.map((key) => {
        const hint = HINT_KEYS[key];
        return (
          <div key={key} className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <Label className="font-medium text-sm" htmlFor={`${id}-${key}`}>
                {t(APP_NAME_KEYS[key])}
              </Label>
              {hint && (
                <p
                  className="text-muted-foreground text-xs"
                  id={`${id}-${key}-hint`}
                >
                  {t(hint)}
                </p>
              )}
            </div>
            <Switch
              id={`${id}-${key}`}
              aria-describedby={hint ? `${id}-${key}-hint` : undefined}
              checked={!muted.includes(key)}
              onCheckedChange={(on) =>
                onChange(
                  on ? muted.filter((one) => one !== key) : [...muted, key],
                )
              }
            />
          </div>
        );
      })}
    </fieldset>
  );
}
