import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useHandlingUnitSettings,
  useUpdateHandlingUnitSettings,
} from "@/hooks/queries/inventory/use-handling-units";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";

const PREFIX = /^\d{6,12}$/;

/**
 * The GS1 company prefix handling units are numbered with (SSCC). Empty
 * numbers them for in-house use only.
 */
export function HandlingUnitNumbering({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const base = useId();
  const settings = useHandlingUnitSettings(workspaceId);
  const update = useUpdateHandlingUnitSettings(workspaceId);
  const [prefix, setPrefix] = useState("");
  const saved = settings.data?.companyPrefix ?? "";
  useEffect(() => setPrefix(saved), [saved]);

  const save = () => {
    const text = prefix.trim();
    if (text === saved) return;
    if (text && !PREFIX.test(text)) {
      toast.error(t("inventory:units.settings.invalid"));
      setPrefix(saved);
      return;
    }
    update.mutate(text || null, {
      onSuccess: () => toast.success(t("inventory:settings.saved")),
      onError: (caught) => {
        setPrefix(saved);
        toast.error(
          inventoryErrorText(caught, t("inventory:documents.toast.failed")),
        );
      },
    });
  };

  return (
    <SettingsSection
      title={t("inventory:units.settings.title")}
      description={t("inventory:units.settings.description")}
    >
      {settings.isPending ? (
        <Skeleton className="h-16 w-full rounded-lg" />
      ) : settings.isError ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsGroup>
          <SettingsRow
            label={t("inventory:units.settings.prefix")}
            htmlFor={`${base}-prefix`}
            description={t("inventory:units.settings.prefixHint")}
          >
            <Input
              id={`${base}-prefix`}
              className="w-full font-mono sm:w-40"
              inputMode="numeric"
              maxLength={12}
              placeholder="0000000"
              value={prefix}
              disabled={update.isPending}
              onChange={(event) =>
                setPrefix(event.target.value.replace(/\D/g, ""))
              }
              onBlur={save}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </SettingsRow>
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
