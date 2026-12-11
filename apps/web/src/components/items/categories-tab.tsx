import {
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Pencil,
  Plus,
  Shapes,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  errorText,
  ListRowStatic,
  ListToolbar,
  MetaLine,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  ItemCategory,
  ItemKind,
  ItemSupply,
  ItemTracking,
} from "@/fetchers/item/item";
import {
  useCreateItemCategory,
  useDeleteItemCategory,
  useUpdateItemCategory,
} from "@/hooks/mutations/item/use-item-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { toast } from "@/lib/toast";
import { unitDisplayName } from "@/lib/workspace-apps";
import {
  ITEM_KINDS,
  ITEM_SUPPLIES,
  useItemLabels,
  useOfferedTrackings,
} from "./item-labels";
import {
  ItemFlag,
  ItemsConfirmDelete,
  ItemsLoadError,
  ItemsRowsSkeleton,
} from "./item-ui";

/** Item categories with their defaults for new items. */
export function CategoriesTab({
  workspaceId,
  canManage,
  creating,
  onCreatingChange,
}: {
  workspaceId: string;
  /** item_settings:manage; without it the list is read-only. */
  canManage: boolean;
  /** The top bar's "New category" opens the dialog through these. */
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const [showArchived, setShowArchived] = useState(false);
  const categories = useItemCategories(workspaceId, showArchived);
  const units = useUnits(workspaceId);
  const update = useUpdateItemCategory(workspaceId);
  const remove = useDeleteItemCategory(workspaceId);
  const [editing, setEditing] = useState<ItemCategory | null>(null);
  const [deleting, setDeleting] = useState<ItemCategory | null>(null);
  const archivedId = useId();
  const list = categories.data?.categories ?? [];
  const unitCode = (unitId: string | null) =>
    units.data?.units.find((unit) => unit.id === unitId)?.code ?? null;

  const setArchived = (category: ItemCategory, archived: boolean) =>
    update.mutate(
      { categoryId: category.id, body: { archived } },
      {
        onSuccess: () =>
          toast.success(
            archived
              ? t("items:categories.archived", { name: category.name })
              : t("items:categories.restored", { name: category.name }),
          ),
        onError: (caught) =>
          toast.error(errorText(caught, t("items:toast.saveError"))),
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <div className="flex items-center gap-2">
          <Switch
            id={archivedId}
            checked={showArchived}
            onCheckedChange={(checked) => setShowArchived(Boolean(checked))}
          />
          <Label htmlFor={archivedId} className="font-normal text-xs">
            {t("items:categories.showArchived")}
          </Label>
        </div>
      </ListToolbar>
      {categories.isPending ? (
        <ItemsRowsSkeleton rows={4} />
      ) : categories.isError ? (
        <ItemsLoadError onRetry={() => void categories.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Shapes aria-hidden />}
          title={t("items:categories.emptyTitle")}
          description={t("items:categories.emptyDescription")}
          action={
            canManage ? (
              <Button size="sm" onClick={() => onCreatingChange(true)}>
                <Plus aria-hidden />
                {t("items:categories.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul
          aria-label={t("items:tabs.categories")}
          className="divide-y divide-border/50 border-border/50 border-b"
        >
          {list.map((category) => (
            <li key={category.id}>
              <ListRowStatic
                title={category.name}
                muted={category.archived}
                meta={
                  <>
                    {category.archived && (
                      <ItemFlag>{t("items:flags.archived")}</ItemFlag>
                    )}
                    <MetaLine
                      parts={[
                        t("items:categories.itemCount", {
                          count: category.itemCount,
                        }),
                        category.defaultKind
                          ? labels.kind[category.defaultKind]
                          : null,
                        category.defaultSupply
                          ? labels.supply[category.defaultSupply]
                          : null,
                        unitCode(category.defaultUnitId),
                      ]}
                    />
                  </>
                }
                actions={
                  canManage ? (
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("items:categories.actionsFor", {
                              name: category.name,
                            })}
                            title={t("items:categories.actionsFor", {
                              name: category.name,
                            })}
                          />
                        }
                      >
                        <MoreHorizontal aria-hidden />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={() => setEditing(category)}>
                          <Pencil aria-hidden />
                          {t("items:actions.edit")}
                        </MenuItem>
                        <MenuItem
                          onClick={() =>
                            setArchived(category, !category.archived)
                          }
                        >
                          {category.archived ? (
                            <ArchiveRestore aria-hidden />
                          ) : (
                            <Archive aria-hidden />
                          )}
                          {category.archived
                            ? t("items:categories.restore")
                            : t("items:categories.archive")}
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem
                          variant="destructive"
                          onClick={() => setDeleting(category)}
                        >
                          <Trash2 aria-hidden />
                          {t("items:actions.delete")}
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  ) : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <CategoryDialog
          workspaceId={workspaceId}
          open={creating || editing !== null}
          category={editing}
          onOpenChange={(open) => {
            if (!open) {
              setEditing(null);
              onCreatingChange(false);
            }
          }}
        />
      )}
      <ItemsConfirmDelete
        name={deleting?.name ?? ""}
        description={t("items:categories.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(
                t("items:categories.deleted", { name: deleting.name }),
              );
              setDeleting(null);
            },
            onError: (caught) =>
              toast.error(errorText(caught, t("items:toast.saveError"))),
          });
        }}
      />
    </div>
  );
}

type CategoryDraft = {
  name: string;
  description: string;
  defaultKind: ItemKind | null;
  defaultSupply: ItemSupply | null;
  defaultTracking: ItemTracking | null;
  defaultUnitId: string | null;
};

function draftOf(category: ItemCategory | null): CategoryDraft {
  return {
    name: category?.name ?? "",
    description: category?.description ?? "",
    defaultKind: category?.defaultKind ?? null,
    defaultSupply: category?.defaultSupply ?? null,
    defaultTracking: category?.defaultTracking ?? null,
    defaultUnitId: category?.defaultUnitId ?? null,
  };
}

/** Creates or edits a category and its defaults. */
function CategoryDialog({
  workspaceId,
  open,
  category,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  category: ItemCategory | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const ids = {
    name: useId(),
    description: useId(),
    kind: useId(),
    supply: useId(),
    tracking: useId(),
    unit: useId(),
  };
  const units = useUnits(open ? workspaceId : undefined);
  const trackings = useOfferedTrackings(workspaceId);
  const create = useCreateItemCategory(workspaceId);
  const update = useUpdateItemCategory(workspaceId);
  const [draft, setDraft] = useState<CategoryDraft>(() => draftOf(category));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(draftOf(category));
      setError(null);
    }
  }, [open, category]);

  const set = <K extends keyof CategoryDraft>(
    key: K,
    value: CategoryDraft[K],
  ) => setDraft((current) => ({ ...current, [key]: value }));
  const none = t("items:categories.noDefault");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const body = {
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      defaultKind: draft.defaultKind,
      defaultSupply: draft.defaultSupply,
      defaultTracking: draft.defaultTracking,
      defaultUnitId: draft.defaultUnitId,
    };
    try {
      if (category) {
        await update.mutateAsync({ categoryId: category.id, body });
      } else {
        await create.mutateAsync(body);
      }
      toast.success(t("items:toast.saved"));
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("items:toast.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {category
                ? t("items:categories.editTitle")
                : t("items:categories.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("items:categories.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("items:fields.name")}</Label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={80}
                required
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.description}>
                {t("items:fields.description")}
              </Label>
              <Textarea
                id={ids.description}
                value={draft.description}
                rows={2}
                maxLength={10000}
                onChange={(event) => set("description", event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.kind}>
                  {t("items:categories.defaultKind")}
                </Label>
                <OptionSelect
                  id={ids.kind}
                  value={draft.defaultKind}
                  noneLabel={none}
                  onChange={(value) =>
                    set("defaultKind", value as ItemKind | null)
                  }
                  options={ITEM_KINDS.map((value) => ({
                    value,
                    label: labels.kind[value],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.supply}>
                  {t("items:categories.defaultSupply")}
                </Label>
                <OptionSelect
                  id={ids.supply}
                  value={draft.defaultSupply}
                  noneLabel={none}
                  onChange={(value) =>
                    set("defaultSupply", value as ItemSupply | null)
                  }
                  options={ITEM_SUPPLIES.map((value) => ({
                    value,
                    label: labels.supply[value],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.tracking}>
                  {t("items:categories.defaultTracking")}
                </Label>
                <OptionSelect
                  id={ids.tracking}
                  value={draft.defaultTracking}
                  noneLabel={none}
                  onChange={(value) =>
                    set("defaultTracking", value as ItemTracking | null)
                  }
                  options={[
                    ...trackings,
                    // Kept as it is while the Lots app is off.
                    ...(draft.defaultTracking &&
                    !trackings.includes(draft.defaultTracking)
                      ? [draft.defaultTracking]
                      : []),
                  ].map((value) => ({
                    value,
                    label: labels.tracking[value],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.unit}>
                  {t("items:categories.defaultUnit")}
                </Label>
                <OptionSelect
                  id={ids.unit}
                  value={draft.defaultUnitId}
                  noneLabel={none}
                  onChange={(value) => set("defaultUnitId", value)}
                  options={(units.data?.units ?? [])
                    .filter(
                      (unit) => unit.active || unit.id === draft.defaultUnitId,
                    )
                    .map((unit) => ({
                      value: unit.id,
                      label: `${unit.code} · ${unitDisplayName(unit, t)}`,
                    }))}
                />
              </div>
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("items:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
              disabled={!draft.name.trim()}
            >
              {t("items:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
