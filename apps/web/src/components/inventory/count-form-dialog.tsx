import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { StockCount } from "@/fetchers/inventory/counts";
import {
  useCreateCount,
  useUpdateCount,
} from "@/hooks/mutations/inventory/use-count-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { OptionSelect } from "../maintenance/maintenance-common";
import { inventoryErrorText } from "./count-errors";
import {
  BinPicker,
  SitePicker,
  StockItemPicker,
  stockItemCode,
} from "./pickers";

type Chosen = { id: string; label: string };

/** Chosen things as removable chips, with a picker that adds one more. */
function ChosenList({
  chosen,
  onRemove,
  children,
}: {
  chosen: readonly Chosen[];
  onRemove: (id: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {children}
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {chosen.map((item) => (
            <li key={item.id}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="max-w-64 gap-1 pointer-coarse:h-10"
                aria-label={t("inventory:counts.form.remove", {
                  name: item.label,
                })}
                onClick={() => onRemove(item.id)}
              >
                <span className="truncate">{item.label}</span>
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Plans a count, or edits one. After the start only its words can change. */
export function CountFormDialog({
  workspaceId,
  count,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  /** Left out: a new count. */
  count?: StockCount;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (count: StockCount) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { canReadItems } = useWorkspacePermission();
  const sites = useSites(workspaceId);
  const categories = useItemCategories(
    workspaceId,
    false,
    open && canReadItems(),
  );
  const create = useCreateCount(workspaceId);
  const update = useUpdateCount(workspaceId, count?.id ?? "");
  const draft = !count || count.status === "draft";

  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState<string | null>(null);
  const [bins, setBins] = useState<Chosen[]>([]);
  const [items, setItems] = useState<Chosen[]>([]);
  const [groups, setGroups] = useState<Chosen[]>([]);
  const [includeZero, setIncludeZero] = useState(false);
  const [blind, setBlind] = useState(true);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Filled each time it opens, never while someone is typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    setName(count?.name ?? "");
    setSiteId(count?.site.id ?? null);
    setBins(
      (count?.scope.bins ?? []).map((bin) => ({ id: bin.id, label: bin.code })),
    );
    setItems(
      (count?.scope.items ?? []).map((item) => ({
        id: item.id,
        label: `${stockItemCode(item)} · ${item.name}`,
      })),
    );
    setGroups(
      (count?.scope.categories ?? []).map((category) => ({
        id: category.id,
        label: category.name,
      })),
    );
    setIncludeZero(count?.scope.includeZero ?? false);
    setBlind(count?.blind ?? true);
    setNotes(count?.notes ?? "");
    setError(null);
  }, [open, count?.id]);

  // With one site there is nothing to choose.
  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const onlySite = live.length === 1 ? live[0]?.id : undefined;
  const site = siteId ?? onlySite ?? null;

  const add =
    (set: React.Dispatch<React.SetStateAction<Chosen[]>>) => (item: Chosen) =>
      set((current) =>
        current.some((known) => known.id === item.id)
          ? current
          : [...current, item],
      );
  const drop =
    (set: React.Dispatch<React.SetStateAction<Chosen[]>>) => (gone: string) =>
      set((current) => current.filter((known) => known.id !== gone));

  const pending = create.isPending || update.isPending;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!site || pending) return;
    setError(null);
    const words = { name: name.trim() || null, notes: notes.trim() || null };
    const plan = {
      siteId: site,
      blind,
      scope: {
        binIds: bins.map((bin) => bin.id),
        itemIds: items.map((item) => item.id),
        categoryIds: groups.map((group) => group.id),
        includeZero,
      },
    };
    try {
      const saved = count
        ? await update.mutateAsync(draft ? { ...words, ...plan } : words)
        : await create.mutateAsync({ ...words, ...plan });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (caught) {
      setError(inventoryErrorText(caught, t("inventory:counts.form.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {count
                ? t("inventory:counts.form.editTitle", { number: count.number })
                : t("inventory:counts.form.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {draft
                ? t("inventory:counts.form.description")
                : t("inventory:counts.form.startedDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={id("name")}>
                {t("inventory:counts.form.name")}
              </Label>
              <Input
                id={id("name")}
                value={name}
                maxLength={200}
                autoComplete="off"
                placeholder={t("inventory:counts.form.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {draft && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor={id("site")}>
                    {t("inventory:counts.form.site")}
                  </Label>
                  <SitePicker
                    id={id("site")}
                    workspaceId={workspaceId}
                    value={site}
                    onChange={(next) => {
                      setSiteId(next);
                      // Bins belong to the site they were chosen in.
                      if (next !== site) setBins([]);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={id("bins")}>
                    {t("inventory:counts.form.bins")}
                  </Label>
                  <ChosenList chosen={bins} onRemove={drop(setBins)}>
                    <BinPicker
                      id={id("bins")}
                      workspaceId={workspaceId}
                      siteId={site}
                      value={null}
                      onChange={(_, bin) =>
                        bin && add(setBins)({ id: bin.id, label: bin.code })
                      }
                    />
                  </ChosenList>
                  <p className="text-muted-foreground text-xs">
                    {bins.length === 0
                      ? t("inventory:counts.form.binsAll")
                      : t("inventory:counts.form.binsBelow")}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={id("items")}>
                    {t("inventory:counts.form.items")}
                  </Label>
                  <ChosenList chosen={items} onRemove={drop(setItems)}>
                    <StockItemPicker
                      id={id("items")}
                      workspaceId={workspaceId}
                      siteId={site ?? undefined}
                      value={null}
                      onChange={(_, item) =>
                        item &&
                        add(setItems)({
                          id: item.id,
                          label: `${stockItemCode(item)} · ${item.name}`,
                        })
                      }
                    />
                  </ChosenList>
                </div>
                {(categories.data?.categories.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor={id("categories")}>
                      {t("inventory:counts.form.categories")}
                    </Label>
                    <ChosenList chosen={groups} onRemove={drop(setGroups)}>
                      <OptionSelect
                        id={id("categories")}
                        value={null}
                        noneLabel={t("inventory:counts.form.addCategory")}
                        options={(categories.data?.categories ?? [])
                          .filter(
                            (category) =>
                              !groups.some((group) => group.id === category.id),
                          )
                          .map((category) => ({
                            value: category.id,
                            label: category.name,
                          }))}
                        onChange={(next) => {
                          const category = categories.data?.categories.find(
                            (known) => known.id === next,
                          );
                          if (category)
                            add(setGroups)({
                              id: category.id,
                              label: category.name,
                            });
                        }}
                      />
                    </ChosenList>
                  </div>
                )}
                <ToggleRow
                  id={id("blind")}
                  label={t("inventory:counts.form.blind")}
                  description={t("inventory:counts.form.blindHint")}
                  checked={blind}
                  onChange={setBlind}
                />
                <ToggleRow
                  id={id("zero")}
                  label={t("inventory:counts.form.includeZero")}
                  description={t("inventory:counts.form.includeZeroHint")}
                  checked={includeZero}
                  onChange={setIncludeZero}
                />
              </>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={id("notes")}>
                {t("inventory:counts.form.notes")}
              </Label>
              <Textarea
                id={id("notes")}
                rows={2}
                maxLength={4000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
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
              {t("inventory:counts.form.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!site}>
              {count
                ? t("inventory:counts.form.save")
                : t("inventory:counts.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        aria-describedby={`${id}-hint`}
        onCheckedChange={onChange}
      />
    </div>
  );
}
