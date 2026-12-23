import { Archive, ArchiveRestore, Gauge, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useCreateGaugeType,
  useUpdateGaugeType,
} from "@/hooks/mutations/quality/use-gauge-type-mutations";
import { useGaugeTypes } from "@/hooks/queries/quality/use-gauge-types";
import { toast } from "@/lib/toast";
import { errorText, QualityLoadError } from "./quality-states";

/** The workspace's gauge types: add, archive and restore. */
export function GaugeTypesSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const nameId = useId();
  const types = useGaugeTypes(workspaceId, true);
  const create = useCreateGaugeType(workspaceId);
  const update = useUpdateGaugeType(workspaceId);
  const [name, setName] = useState("");
  const rows = types.data?.types ?? [];
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  return (
    <SettingsSection
      title={t("quality:gaugeTypes.title")}
      description={t("quality:gaugeTypes.description")}
    >
      {types.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : types.isError ? (
        <QualityLoadError onRetry={() => void types.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<Gauge />}
          title={t("quality:gaugeTypes.empty")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((type) => (
            <div
              key={type.id}
              className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
            >
              <span
                className={
                  type.archivedAt
                    ? "min-w-0 flex-1 break-words text-muted-foreground text-sm"
                    : "min-w-0 flex-1 break-words font-medium text-sm"
                }
              >
                {type.name}
              </span>
              {type.archivedAt && (
                <Badge variant="secondary">{t("quality:types.archived")}</Badge>
              )}
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("quality:gaugeTypes.used", { count: type.gaugeCount })}
              </span>
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                aria-label={
                  type.archivedAt
                    ? t("quality:types.restoreNamed", { name: type.name })
                    : t("quality:types.archiveNamed", { name: type.name })
                }
                onClick={() =>
                  update.mutate(
                    { typeId: type.id, archived: !type.archivedAt },
                    { onError: failed },
                  )
                }
              >
                {type.archivedAt ? (
                  <ArchiveRestore aria-hidden className="size-3" />
                ) : (
                  <Archive aria-hidden className="size-3" />
                )}
                {type.archivedAt
                  ? t("quality:types.restore")
                  : t("quality:types.archive")}
              </Button>
            </div>
          ))}
        </SettingsGroup>
      )}
      <form
        className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(name.trim(), {
            onSuccess: () => setName(""),
            onError: failed,
          });
        }}
      >
        <label htmlFor={nameId} className="sr-only">
          {t("quality:gaugeTypes.name")}
        </label>
        <Input
          id={nameId}
          required
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("quality:gaugeTypes.namePlaceholder")}
          className="min-[480px]:max-w-80 min-[480px]:flex-1"
        />
        <Button
          type="submit"
          variant="outline"
          loading={create.isPending}
          disabled={!name.trim()}
        >
          <Plus aria-hidden />
          {t("quality:gaugeTypes.add")}
        </Button>
      </form>
    </SettingsSection>
  );
}
