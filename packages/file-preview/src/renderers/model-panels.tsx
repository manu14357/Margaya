import type { KeyboardEvent } from "react";
import { TextButton } from "../components/ui";
import { usePreview } from "../context";
import { type FilePreviewLabels, formatLabel } from "../labels";
import { type ModelPart, partState } from "./model-parts";
import type { ModelMeasures } from "./model-scene";

export type LengthUnit = "mm" | "in";

const MM_PER_INCH = 25.4;

function numberText(value: number, unit: LengthUnit, locale?: string) {
  const magnitude = Math.abs(value);
  // Fewer decimals as the numbers grow: a 0.5 mm feature and a 4 m frame
  // both read well.
  const digits =
    unit === "in"
      ? magnitude >= 100
        ? 1
        : magnitude >= 10
          ? 2
          : 3
      : magnitude >= 1000
        ? 0
        : magnitude >= 100
          ? 1
          : 2;
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: digits,
  }).format(value);
}

/** "W × D × H" of a size in millimetres, shown in `unit`. */
export function formatModelSize(
  size: readonly [number, number, number],
  unit: LengthUnit,
  locale?: string,
): string {
  return size
    .map((millimetres) =>
      numberText(
        unit === "in" ? millimetres / MM_PER_INCH : millimetres,
        unit,
        locale,
      ),
    )
    .join(" × ");
}

type UnitLabels = Pick<
  FilePreviewLabels,
  "millimetres" | "centimetres" | "metres" | "inches"
>;

/**
 * An area (`power` 2) or a volume (3) given in millimetres, with its unit:
 * inches when asked, else whichever of mm, cm and m keeps the number short.
 */
export function formatModelMeasure(
  value: number,
  power: 2 | 3,
  unit: LengthUnit,
  labels: UnitLabels,
  locale?: string,
): string {
  const mark = power === 2 ? "²" : "³";
  if (unit === "in") {
    return `${numberText(value / MM_PER_INCH ** power, unit, locale)} ${labels.inches}${mark}`;
  }
  const steps: Array<[number, string]> = [
    [1000 ** power, labels.metres],
    [10 ** power, labels.centimetres],
    [1, labels.millimetres],
  ];
  // A hundred of the larger unit is where it reads better.
  const [divisor, name] = steps.find(([size]) => value >= size * 100) ??
    steps[2] ?? [1, labels.millimetres];
  return `${numberText(value / divisor, unit, locale)} ${name}${mark}`;
}

/** Size, surface area and volume with a millimetre / inch switch. */
export function ModelMeasuresPanel({
  measures,
  unit,
  onUnitChange,
}: {
  measures: ModelMeasures;
  unit: LengthUnit;
  onUnitChange: (unit: LengthUnit) => void;
}) {
  const { labels } = usePreview();
  const { size, area, volume } = measures;
  if (!size) return null;
  const rows: Array<[string, string]> = [
    [
      labels.modelSize,
      `${formatModelSize(size, unit)} ${unit === "in" ? labels.inches : labels.millimetres}`,
    ],
  ];
  if (area) {
    rows.push([labels.surfaceArea, formatModelMeasure(area, 2, unit, labels)]);
  }
  if (volume) {
    rows.push([
      labels.modelVolume,
      formatModelMeasure(volume, 3, unit, labels),
    ]);
  }
  return (
    <div className="mfp-model-size">
      <dl className="mfp-model-size-text">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt className="mfp-muted">{name}</dt>{" "}
            <dd className="mfp-model-size-value">{value}</dd>
          </div>
        ))}
      </dl>
      {/* biome-ignore lint/a11y/useSemanticElements: a labelled pair of toggle buttons, not a form, so no fieldset */}
      <div
        className="mfp-segmented"
        role="group"
        aria-label={labels.unitToggle}
      >
        <TextButton pressed={unit === "mm"} onClick={() => onUnitChange("mm")}>
          {labels.millimetres}
        </TextButton>
        <TextButton pressed={unit === "in"} onClick={() => onUnitChange("in")}>
          {labels.inches}
        </TextButton>
      </div>
    </div>
  );
}

/** The model's parts, each with a show / hide checkbox. */
export function ModelPartsPanel({
  id,
  parts,
  hidden,
  onToggle,
  onShowAll,
  onClose,
}: {
  id: string;
  parts: readonly ModelPart[];
  hidden: ReadonlySet<string>;
  onToggle: (part: ModelPart) => void;
  onShowAll: () => void;
  /** Escape inside the panel; the caller returns focus to its button. */
  onClose: () => void;
}) {
  const { labels } = usePreview();
  // Escape closes the panel only, not a dialog around the preview.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <aside
      id={id}
      className="mfp-model-parts"
      aria-label={labels.parts}
      onKeyDown={onKeyDown}
    >
      <div className="mfp-model-parts-head">
        <p className="mfp-model-parts-title">
          {formatLabel(labels.partsCount, {
            count: parts.filter((part) => !part.group).length,
          })}
        </p>
        <TextButton disabled={hidden.size === 0} onClick={onShowAll}>
          {labels.showAllParts}
        </TextButton>
      </div>
      <ul className="mfp-model-parts-list">
        {parts.map((part, position) => {
          const name =
            part.name ||
            formatLabel(labels.unnamedPart, { number: position + 1 });
          const state = partState(parts, hidden, part);
          return (
            <li key={part.id}>
              <label
                className="mfp-model-part"
                data-group={part.group || undefined}
                style={{ paddingInlineStart: 8 + Math.min(part.depth, 6) * 16 }}
                title={name}
              >
                <input
                  ref={(input) => {
                    if (input) input.indeterminate = state === "some";
                  }}
                  type="checkbox"
                  checked={state !== "hidden"}
                  aria-label={formatLabel(labels.togglePart, { name })}
                  onChange={() => onToggle(part)}
                />
                <span className="mfp-truncate">{name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
