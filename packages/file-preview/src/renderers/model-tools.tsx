import { FlipHorizontal2, X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton, TextButton } from "../components/ui";
import { usePreview } from "../context";
import { formatLabel } from "../labels";
import { formatModelLength, type LengthUnit } from "./model-panels";
import { distanceBetween } from "./model-pose";
import type { ModelSection } from "./model-scene";
import type { ModelStage } from "./model-stage";

// The controls of the tools that are on, over the model: a section cut, an
// exploded view and a distance between two points.

function ToolRow({
  name,
  onClose,
  children,
}: {
  name: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { labels } = usePreview();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of tool controls, not a form, so no fieldset
    <div className="mfp-model-tool" role="group" aria-label={name}>
      <span className="mfp-model-tool-name" aria-hidden="true">
        {name}
      </span>
      {children}
      <IconButton
        className="mfp-model-tool-close"
        label={formatLabel(labels.closeTool, { name })}
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </IconButton>
    </div>
  );
}

const AXES = ["X", "Y", "Z"] as const;

function SectionRow({
  stage,
  section,
}: {
  stage: ModelStage;
  section: ModelSection;
}) {
  const { labels } = usePreview();
  const { box } = stage.model ?? {};
  const low = box?.min[section.axis] ?? 0;
  const high = box?.max[section.axis] ?? 0;
  const position = formatModelLength(
    low + (high - low) * section.at,
    stage.unit,
    labels,
  );
  return (
    <ToolRow name={labels.section} onClose={() => stage.setSection(null)}>
      {/* biome-ignore lint/a11y/useSemanticElements: a labelled set of toggle buttons, not a form, so no fieldset */}
      <div
        className="mfp-segmented"
        role="group"
        aria-label={labels.sectionAxis}
      >
        {AXES.map((name, axis) => (
          <TextButton
            key={name}
            pressed={section.axis === axis}
            onClick={() =>
              stage.setSection({ ...section, axis: axis as 0 | 1 | 2 })
            }
          >
            {name}
          </TextButton>
        ))}
      </div>
      <input
        className="mfp-model-range"
        type="range"
        min={0}
        max={1}
        step={0.005}
        value={section.at}
        aria-label={labels.sectionPosition}
        aria-valuetext={position}
        onChange={(event) =>
          stage.setSection({ ...section, at: Number(event.target.value) })
        }
      />
      <span className="mfp-model-tool-value">{position}</span>
      <IconButton
        label={labels.sectionFlip}
        pressed={section.flip}
        onClick={() => stage.setSection({ ...section, flip: !section.flip })}
      >
        <FlipHorizontal2 aria-hidden="true" />
      </IconButton>
    </ToolRow>
  );
}

function ExplodeRow({ stage, amount }: { stage: ModelStage; amount: number }) {
  const { labels } = usePreview();
  const share = `${Math.round(amount * 100)}%`;
  return (
    <ToolRow name={labels.explode} onClose={() => stage.setExploded(null)}>
      <input
        className="mfp-model-range"
        type="range"
        min={0}
        max={2}
        step={0.02}
        value={amount}
        aria-label={labels.explodeAmount}
        aria-valuetext={share}
        onChange={(event) => stage.setExploded(Number(event.target.value))}
      />
      <span className="mfp-model-tool-value">{share}</span>
    </ToolRow>
  );
}

function MeasureRow({ stage }: { stage: ModelStage }) {
  const { labels } = usePreview();
  const [first, second] = stage.points;
  const length = (value: number, unit: LengthUnit = stage.unit) =>
    formatModelLength(value, unit, labels);
  const found = first && second ? distanceBetween(first, second) : null;
  return (
    <ToolRow name={labels.measure} onClose={() => stage.setMeasuring(false)}>
      <output className="mfp-model-tool-text">
        {found ? (
          <>
            <strong className="mfp-model-tool-value">
              {length(found.distance)}
            </strong>
            {AXES.map((axis, at) => (
              <span key={axis} className="mfp-model-tool-value mfp-muted">
                {axis} {length(found.along[at] ?? 0)}
              </span>
            ))}
          </>
        ) : first ? (
          labels.measureSecond
        ) : (
          labels.measureFirst
        )}
      </output>
      {first ? (
        <TextButton onClick={() => stage.clearPoints()}>
          {labels.measureClear}
        </TextButton>
      ) : null}
    </ToolRow>
  );
}

export function ModelStageTools({ stage }: { stage: ModelStage }) {
  const { model, section, exploded, measuring } = stage;
  if (!model || (!section && exploded === null && !measuring)) return null;
  return (
    <div className="mfp-model-tools">
      {section ? <SectionRow stage={stage} section={section} /> : null}
      {exploded !== null ? (
        <ExplodeRow stage={stage} amount={exploded} />
      ) : null}
      {measuring ? <MeasureRow stage={stage} /> : null}
    </div>
  );
}
