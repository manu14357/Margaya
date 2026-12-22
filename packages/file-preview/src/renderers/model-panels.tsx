import { ChevronRight, X } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { IconButton, TextButton } from "../components/ui";
import { usePreview } from "../context";
import { type FilePreviewLabels, formatLabel } from "../labels";
import { type ModelPart, partState, visibleParts } from "./model-parts";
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

/** A length given in millimetres, with its unit. */
export function formatModelLength(
  value: number,
  unit: LengthUnit,
  labels: Pick<FilePreviewLabels, "millimetres" | "inches">,
  locale?: string,
): string {
  return unit === "in"
    ? `${numberText(value / MM_PER_INCH, unit, locale)} ${labels.inches}`
    : `${numberText(value, unit, locale)} ${labels.millimetres}`;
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

/** More rows than this are found by searching; drawing them all is slow. */
const MAX_ROWS = 600;
/** A longer list gets a search field. */
const SEARCH_FROM = 12;
/** A longer list starts with its assemblies folded. */
const FOLD_FROM = 120;

/** What the list says about the selected part. */
export type PartDetails = {
  size: readonly [number, number, number] | null;
};

/**
 * The model's parts as a tree: a checkbox shows or hides a part, its name
 * selects it in the model.
 */
export function ModelPartsPanel({
  id,
  parts,
  hidden,
  selected,
  details,
  unit = "mm",
  onToggle,
  onSelect,
  onIsolate,
  onShowAll,
  onClose,
}: {
  id: string;
  parts: readonly ModelPart[];
  hidden: ReadonlySet<string>;
  /** The selected row's id. */
  selected: string | null;
  details?: PartDetails | null;
  unit?: LengthUnit;
  onToggle: (part: ModelPart) => void;
  onSelect: (part: ModelPart | null) => void;
  onIsolate: (part: ModelPart) => void;
  onShowAll: () => void;
  /** Escape inside the panel; the caller returns focus to its button. */
  onClose: () => void;
}) {
  const { labels } = usePreview();
  const [search, setSearch] = useState("");
  const [folded, setFolded] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        parts.length > FOLD_FROM
          ? parts.filter((part) => part.group).map((part) => part.id)
          : [],
      ),
  );
  const listRef = useRef<HTMLUListElement>(null);
  const nested = parts.some((part) => part.group);
  const numbers = useMemo(
    () => new Map(parts.map((part, at) => [part.id, at + 1])),
    [parts],
  );
  const rows = useMemo(
    () => visibleParts(parts, search, folded),
    [parts, search, folded],
  );
  const chosen = parts.find((part) => part.id === selected);

  // Chosen in the model: unfold what holds it and bring it into view.
  useEffect(() => {
    if (!selected) return;
    const at = parts.findIndex((part) => part.id === selected);
    let depth = parts[at]?.depth ?? 0;
    const holders: string[] = [];
    for (let row = at - 1; row >= 0 && depth > 0; row -= 1) {
      const part = parts[row];
      if (!part || part.depth >= depth) continue;
      holders.push(part.id);
      depth = part.depth;
    }
    setFolded((current) =>
      holders.some((row) => current.has(row))
        ? new Set([...current].filter((row) => !holders.includes(row)))
        : current,
    );
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector('[aria-current="true"]')
        ?.scrollIntoView?.({ block: "nearest" });
    });
  }, [selected, parts]);

  // Escape closes the panel only, not a dialog around the preview.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  const nameOf = (part: ModelPart) =>
    part.name ||
    formatLabel(labels.unnamedPart, { number: numbers.get(part.id) ?? 0 });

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
        <IconButton label={labels.closeParts} onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      {parts.length >= SEARCH_FROM ? (
        <input
          className="mfp-model-parts-search"
          type="search"
          value={search}
          placeholder={labels.searchParts}
          aria-label={labels.searchParts}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      <ul ref={listRef} className="mfp-model-parts-list">
        {rows.slice(0, MAX_ROWS).map((part) => {
          const name = nameOf(part);
          const state = partState(parts, hidden, part);
          const open = !folded.has(part.id);
          const isSelected = part.id === selected;
          return (
            <li key={part.id}>
              <div
                className="mfp-model-part"
                data-group={part.group || undefined}
                data-off={state === "hidden" || undefined}
                data-selected={isSelected || undefined}
                style={{ paddingInlineStart: 4 + Math.min(part.depth, 6) * 14 }}
              >
                {part.group && !search ? (
                  <button
                    type="button"
                    className="mfp-model-part-fold"
                    aria-label={formatLabel(labels.foldPart, { name })}
                    aria-expanded={open}
                    onClick={() => {
                      const next = new Set(folded);
                      if (open) next.add(part.id);
                      else next.delete(part.id);
                      setFolded(next);
                    }}
                  >
                    <ChevronRight aria-hidden="true" />
                  </button>
                ) : nested ? (
                  <span className="mfp-model-part-fold" aria-hidden="true" />
                ) : null}
                <input
                  ref={(input) => {
                    if (input) input.indeterminate = state === "some";
                  }}
                  type="checkbox"
                  checked={state !== "hidden"}
                  aria-label={formatLabel(labels.togglePart, { name })}
                  onChange={() => onToggle(part)}
                />
                <button
                  type="button"
                  className="mfp-model-part-name"
                  title={name}
                  aria-current={isSelected || undefined}
                  onClick={() => onSelect(isSelected ? null : part)}
                >
                  <span className="mfp-truncate">{name}</span>
                </button>
              </div>
            </li>
          );
        })}
        {rows.length === 0 ? (
          <li className="mfp-model-parts-note">{labels.noPartFound}</li>
        ) : null}
        {rows.length > MAX_ROWS ? (
          <li className="mfp-model-parts-note">
            {formatLabel(labels.morePartsHidden, { count: MAX_ROWS })}
          </li>
        ) : null}
      </ul>
      {chosen ? (
        <div className="mfp-model-parts-foot">
          <div className="mfp-model-parts-chosen">
            <p className="mfp-truncate">{nameOf(chosen)}</p>
            {details?.size ? (
              <p className="mfp-muted">
                {formatModelSize(details.size, unit)}{" "}
                {unit === "in" ? labels.inches : labels.millimetres}
              </p>
            ) : null}
          </div>
          <TextButton onClick={() => onIsolate(chosen)}>
            {labels.onlyThisPart}
          </TextButton>
        </div>
      ) : null}
    </aside>
  );
}
