import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveItem } from "@/components/items/item-properties-panel";
import {
  OptionSelect,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ItemDetail } from "@/fetchers/item/item";
import { formatNumber } from "@/lib/format";
import { typedDecimal } from "@/lib/typed-decimal";

/** kg/m3; what a drawing's material note usually means. */
const DENSITIES = {
  steel: 7850,
  stainless: 7900,
  castIron: 7200,
  aluminium: 2700,
  brass: 8500,
  copper: 8960,
  titanium: 4500,
  nylon: 1140,
  abs: 1050,
  acetal: 1410,
} as const;
type Material = keyof typeof DENSITIES;
const MATERIALS = Object.keys(DENSITIES) as Material[];

/** As the item keeps it: six decimals, so a small screw still weighs. */
export function weightOf(volumeMm3: number, density: number): number {
  const weight = Number((volumeMm3 * density * 1e-9).toPrecision(5));
  return Number(weight.toFixed(6));
}

export function formatWeight(weightKg: number, language: string) {
  return formatNumber(weightKg, { maximumSignificantDigits: 5 }, language);
}

/** Volume times a density a person picks, offered as the item's weight. */
export function ModelWeightSection({
  workspaceId,
  item,
  volume,
  canEdit,
}: {
  workspaceId: string;
  item: ItemDetail;
  /** In mm3; null when the model isn't closed. */
  volume: number | null;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { save, pending, dialog } = useSaveItem(workspaceId, item.id);
  const [material, setMaterial] = useState<Material | null>("steel");
  const [density, setDensity] = useState(String(DENSITIES.steel));
  const names: Record<Material, string> = {
    steel: t("items:model3d.materials.steel"),
    stainless: t("items:model3d.materials.stainless"),
    castIron: t("items:model3d.materials.castIron"),
    aluminium: t("items:model3d.materials.aluminium"),
    brass: t("items:model3d.materials.brass"),
    copper: t("items:model3d.materials.copper"),
    titanium: t("items:model3d.materials.titanium"),
    nylon: t("items:model3d.materials.nylon"),
    abs: t("items:model3d.materials.abs"),
    acetal: t("items:model3d.materials.acetal"),
  };
  const value = Number(typedDecimal(density) || Number.NaN);
  const valid = Number.isFinite(value) && value > 0 && value <= 30_000;
  const weight = volume && valid ? weightOf(volume, value) : null;
  const shown = (kg: number) =>
    t("items:model3d.weight.value", {
      weight: formatWeight(kg, i18n.language),
    });

  return (
    <RecordSection id={`${id}-title`} title={t("items:model3d.weight.title")}>
      <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-3">
        <p className="text-muted-foreground text-sm">
          {volume
            ? t("items:model3d.weight.description")
            : t("items:model3d.weight.noVolume")}
        </p>
        {volume && canEdit && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-40 flex-1 gap-1.5 sm:max-w-56">
              <Label htmlFor={`${id}-material`}>
                {t("items:model3d.weight.material")}
              </Label>
              <OptionSelect
                id={`${id}-material`}
                value={material}
                noneLabel={t("items:model3d.materials.other")}
                options={MATERIALS.map((key) => ({
                  value: key,
                  label: names[key],
                }))}
                onChange={(next) => {
                  setMaterial(next as Material | null);
                  if (next) setDensity(String(DENSITIES[next as Material]));
                }}
              />
            </div>
            <div className="grid w-36 gap-1.5">
              <Label htmlFor={`${id}-density`}>
                {t("items:model3d.weight.density")}
              </Label>
              <Input
                id={`${id}-density`}
                inputMode="decimal"
                value={density}
                aria-invalid={!valid || undefined}
                onChange={(event) => {
                  setDensity(event.target.value);
                  setMaterial(null);
                }}
              />
            </div>
            <Button
              variant="outline"
              loading={pending}
              disabled={weight === null || weight === item.weightKg}
              onClick={() => weight !== null && void save({ weightKg: weight })}
            >
              {weight === null
                ? t("items:model3d.weight.save")
                : t("items:model3d.weight.saveValue", {
                    weight: shown(weight),
                  })}
            </Button>
          </div>
        )}
        <p className="text-sm">
          {item.weightKg === null
            ? t("items:model3d.weight.none")
            : t("items:model3d.weight.current", {
                weight: shown(item.weightKg),
              })}
        </p>
      </div>
      {dialog}
    </RecordSection>
  );
}
