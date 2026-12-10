import { useTranslation } from "react-i18next";
import type {
  ItemKind,
  ItemRevisionStatus,
  ItemSettings,
  ItemSupply,
  ItemTracking,
  SupersessionMode,
  TaskItemRole,
} from "@/fetchers/item/item";

export const ITEM_KINDS: readonly ItemKind[] = [
  "part",
  "material",
  "tool",
  "consumable",
  "service",
];
export const ITEM_SUPPLIES: readonly ItemSupply[] = ["make", "buy", "stock"];
/** What this version offers; batch and serial come with the Lots module. */
export type OfferedTracking = Extract<ItemTracking, "none" | "quantity">;
export const OFFERED_TRACKINGS: readonly OfferedTracking[] = [
  "none",
  "quantity",
];

/** A stored tracking as one this version offers (batch and serial can't be saved yet). */
export function offeredTracking(
  tracking: ItemTracking | null | undefined,
): OfferedTracking | null {
  return tracking === "none" || tracking === "quantity" ? tracking : null;
}
export const REVISION_STATUSES: readonly ItemRevisionStatus[] = [
  "draft",
  "released",
  "obsolete",
];
export const TASK_ITEM_ROLES: readonly TaskItemRole[] = [
  "material",
  "output",
  "reference",
];
export const SUPERSESSION_MODES: readonly SupersessionMode[] = [
  "consume_first",
  "prefer_new",
  "stock_only",
  "no_stock",
];
export const RELEASE_CONTROLS: readonly ItemSettings["releaseControl"][] = [
  "off",
  "warn",
  "enforce",
];
export const NUMBER_MODES: readonly ItemSettings["numberMode"][] = [
  "auto",
  "manual",
];

/** Static i18n labels for the app's enums. */
export function useItemLabels() {
  const { t } = useTranslation();
  return {
    kind: {
      part: t("items:kind.part"),
      material: t("items:kind.material"),
      tool: t("items:kind.tool"),
      consumable: t("items:kind.consumable"),
      service: t("items:kind.service"),
    } satisfies Record<ItemKind, string>,
    supply: {
      make: t("items:supply.make"),
      buy: t("items:supply.buy"),
      stock: t("items:supply.stock"),
    } satisfies Record<ItemSupply, string>,
    tracking: {
      none: t("items:tracking.none"),
      quantity: t("items:tracking.quantity"),
      batch: t("items:tracking.batch"),
      serial: t("items:tracking.serial"),
    } satisfies Record<ItemTracking, string>,
    status: {
      draft: t("items:status.draft"),
      released: t("items:status.released"),
      obsolete: t("items:status.obsolete"),
    } satisfies Record<ItemRevisionStatus, string>,
    role: {
      material: t("items:role.material"),
      output: t("items:role.output"),
      reference: t("items:role.reference"),
    } satisfies Record<TaskItemRole, string>,
    mode: {
      consume_first: t("items:supersession.modes.consume_first"),
      prefer_new: t("items:supersession.modes.prefer_new"),
      stock_only: t("items:supersession.modes.stock_only"),
      no_stock: t("items:supersession.modes.no_stock"),
    } satisfies Record<SupersessionMode, string>,
    releaseControl: {
      off: t("items:settings.releaseControl.off"),
      warn: t("items:settings.releaseControl.warn"),
      enforce: t("items:settings.releaseControl.enforce"),
    } satisfies Record<ItemSettings["releaseControl"], string>,
    numberMode: {
      auto: t("items:settings.numberMode.auto"),
      manual: t("items:settings.numberMode.manual"),
    } satisfies Record<ItemSettings["numberMode"], string>,
  };
}

export type ItemLabels = ReturnType<typeof useItemLabels>;

/** "IT-00012" or "IT-00012 rev B": the initial revision has no label. */
export function itemNumberText(
  item: { number: string; revision: string },
  revLabel: (revision: string) => string,
) {
  return item.revision
    ? `${item.number} ${revLabel(item.revision)}`
    : item.number;
}
