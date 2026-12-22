import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { StorageType } from "@/fetchers/inventory/stock";
import { useStorageTypeActions } from "@/hooks/mutations/inventory/use-stock-mutations";
import { useStorageTypes } from "@/hooks/queries/inventory/use-stock";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";

const MAX_NAME = 40;

/** The workspace's storage types: locations carry them, rules ask for them. */
export function StorageTypeSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const base = useId();
  const types = useStorageTypes(workspaceId);
  const { create } = useStorageTypeActions(workspaceId);
  const [name, setName] = useState("");
  const rows = types.data?.storageTypes ?? [];
  const onError = (caught: unknown) =>
    toast.error(
      inventoryErrorText(caught, t("inventory:documents.toast.failed")),
    );
  return (
    <SettingsSection
      title={t("inventory:storageTypes.title")}
      description={t("inventory:storageTypes.description")}
    >
      {types.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : types.isError ? (
        <LoadError onRetry={() => void types.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<Boxes />}
          title={t("inventory:storageTypes.empty")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((type) => (
            <StorageTypeRow
              key={type.id}
              workspaceId={workspaceId}
              type={type}
              onError={onError}
            />
          ))}
        </SettingsGroup>
      )}
      <form
        className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          create.mutate(name.trim(), {
            onSuccess: () => setName(""),
            onError,
          });
        }}
      >
        <label htmlFor={`${base}-name`} className="sr-only">
          {t("inventory:storageTypes.name")}
        </label>
        <Input
          id={`${base}-name`}
          required
          maxLength={MAX_NAME}
          value={name}
          placeholder={t("inventory:storageTypes.placeholder")}
          onChange={(event) => setName(event.target.value)}
          className="min-[480px]:max-w-72 min-[480px]:flex-1"
        />
        <Button
          type="submit"
          variant="outline"
          loading={create.isPending}
          disabled={!name.trim()}
        >
          <Plus aria-hidden />
          {t("inventory:storageTypes.add")}
        </Button>
      </form>
    </SettingsSection>
  );
}

function StorageTypeRow({
  workspaceId,
  type,
  onError,
}: {
  workspaceId: string;
  type: StorageType;
  onError: (caught: unknown) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { rename, remove } = useStorageTypeActions(workspaceId);
  const [draft, setDraft] = useState<string | null>(null);
  const inUse = type.locations + type.rules > 0;

  if (draft !== null) {
    return (
      <form
        className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          rename.mutate(
            { typeId: type.id, name: draft.trim() },
            { onSuccess: () => setDraft(null), onError },
          );
        }}
      >
        <label htmlFor={`${base}-rename`} className="sr-only">
          {t("inventory:storageTypes.renameNamed", { name: type.name })}
        </label>
        <Input
          id={`${base}-rename`}
          required
          autoFocus
          maxLength={MAX_NAME}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 sm:max-w-72"
        />
        <Button type="submit" size="sm" loading={rename.isPending}>
          {t("inventory:documents.save")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setDraft(null)}
        >
          {t("inventory:documents.cancel")}
        </Button>
      </form>
    );
  }
  return (
    <div className="flex min-h-12 items-center gap-x-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium text-sm">{type.name}</p>
        <p className="text-muted-foreground text-xs">
          {inUse
            ? t("inventory:storageTypes.usedBy", {
                locations: t("inventory:storageTypes.locations", {
                  count: type.locations,
                }),
                rules: t("inventory:storageTypes.rules", { count: type.rules }),
              })
            : t("inventory:storageTypes.unused")}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("inventory:storageTypes.renameNamed", {
          name: type.name,
        })}
        title={t("inventory:storageTypes.renameNamed", { name: type.name })}
        onClick={() => setDraft(type.name)}
      >
        <Pencil aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={inUse || remove.isPending}
        aria-label={t("inventory:settings.deleteNamed", { name: type.name })}
        title={
          inUse
            ? t("inventory:storageTypes.inUse")
            : t("inventory:settings.deleteNamed", { name: type.name })
        }
        onClick={() => remove.mutate(type.id, { onError })}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}
