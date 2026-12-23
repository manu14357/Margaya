import { ChevronsUpDown, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemPicker } from "@/components/item-method/item-picker";
import { LotPicker } from "@/components/lots/lot-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useItemLots } from "@/hooks/queries/lot/use-lot-settings";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

/** Every kind of item can be nonconforming, a bought tool included. */
const ITEM_KINDS = ["part", "material", "tool", "consumable", "service"];

export type LineDraft = {
  /** The picked item (Items app); the description starts as its name. */
  itemId: string | null;
  description: string;
  /** The lot itself, for an item tracked by batch or serial number. */
  lotId: string | null;
  lot: string;
  quantity: string;
  note: string;
};

export const EMPTY_LINE: LineDraft = {
  itemId: null,
  description: "",
  lotId: null,
  lot: "",
  quantity: "",
  note: "",
};

/** True when the Items app is on and this person may read items. */
export function useItemsReadable(workspaceId: string): boolean {
  const on = useWorkspaceApps(workspaceId).isEnabled("items");
  const { canReadItems } = useWorkspacePermission();
  return on && canReadItems();
}

/** True when the Lots app is on and this person may read lots. */
export function useLotsReadable(workspaceId: string): boolean {
  const on = useWorkspaceApps(workspaceId).isEnabled("lots");
  const { canReadLots } = useWorkspacePermission();
  return on && canReadLots();
}

/**
 * The fields of one affected material line, shared by "Add material", the
 * line's editor and the New NCR dialog.
 */
export function LineFields({
  workspaceId,
  value,
  onChange,
  withNote = true,
  noteOnly = false,
  required = true,
}: {
  workspaceId: string;
  value: LineDraft;
  onChange: (value: LineDraft) => void;
  withNote?: boolean;
  /** A decided line: what it covers is settled, only its note changes. */
  noteOnly?: boolean;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const ids = {
    item: useId(),
    description: useId(),
    lot: useId(),
    quantity: useId(),
    note: useId(),
  };
  const items = useItemsReadable(workspaceId);
  const lots = useLotsReadable(workspaceId);
  const ofItem = useItemLots(
    workspaceId,
    value.itemId ?? "",
    { scope: "all", limit: "1" },
    lots && !noteOnly,
  );
  const tracking = value.itemId ? ofItem.data?.tracking : undefined;
  const tracked = lots && (tracking === "batch" || tracking === "serial");
  const [picking, setPicking] = useState(false);
  const set = (patch: Partial<LineDraft>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-3">
      {items && !noteOnly && (
        <div className="flex items-center gap-2">
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <Button
                id={ids.item}
                type="button"
                variant="outline"
                size="sm"
                className="max-w-full justify-between gap-2 font-normal pointer-coarse:min-h-11"
              >
                <span className="truncate">
                  {value.itemId
                    ? t("quality:lines.changeItem")
                    : t("quality:lines.chooseItem")}
                </span>
                <ChevronsUpDown
                  aria-hidden
                  className="size-3.5 text-muted-foreground"
                />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="w-[min(26rem,calc(100vw-3rem))] p-2"
            >
              <ItemPicker
                workspaceId={workspaceId}
                kinds={ITEM_KINDS}
                value={null}
                label={t("quality:lines.chooseItem")}
                onChange={(item) => {
                  const code = item.revision
                    ? `${item.number} ${item.revision}`
                    : item.number;
                  set({
                    itemId: item.id,
                    ...(item.id === value.itemId
                      ? {}
                      : { lotId: null, lot: "" }),
                    description: `${code} · ${item.name}`.slice(0, 200),
                  });
                  setPicking(false);
                }}
              />
            </PopoverContent>
          </Popover>
          {value.itemId && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("quality:lines.clearItem")}
              title={t("quality:lines.clearItem")}
              onClick={() => set({ itemId: null, lotId: null })}
            >
              <X aria-hidden />
            </Button>
          )}
        </div>
      )}
      {!noteOnly && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_7rem]">
          <div className="space-y-1.5">
            <Label htmlFor={ids.description}>
              {t("quality:lines.description")}
            </Label>
            <Input
              id={ids.description}
              required={required}
              maxLength={200}
              value={value.description}
              onChange={(event) => set({ description: event.target.value })}
              placeholder={t("quality:lines.descriptionPlaceholder")}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:contents">
            <div className="space-y-1.5">
              <Label htmlFor={ids.lot}>{t("quality:lines.lot")}</Label>
              {tracked && value.itemId ? (
                <LotPicker
                  id={ids.lot}
                  workspaceId={workspaceId}
                  itemId={value.itemId}
                  serial={tracking === "serial"}
                  value={value.lotId}
                  onChange={(lotId, lot) =>
                    set({ lotId, lot: lot?.number ?? "" })
                  }
                />
              ) : (
                <Input
                  id={ids.lot}
                  maxLength={200}
                  value={value.lot}
                  onChange={(event) =>
                    set({ lotId: null, lot: event.target.value })
                  }
                />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.quantity}>
                {t("quality:lines.quantity")}
              </Label>
              <Input
                id={ids.quantity}
                inputMode="decimal"
                value={value.quantity}
                onChange={(event) => set({ quantity: event.target.value })}
              />
            </div>
          </div>
        </div>
      )}
      {tracked && value.lotId && !noteOnly && (
        <p className="text-muted-foreground text-xs">
          {t("lots:page.holds.untilDecided")}
        </p>
      )}
      {withNote && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.note}>{t("quality:lines.note")}</Label>
          <Input
            id={ids.note}
            maxLength={2000}
            value={value.note}
            onChange={(event) => set({ note: event.target.value })}
            placeholder={t("quality:lines.notePlaceholder")}
          />
        </div>
      )}
    </div>
  );
}
