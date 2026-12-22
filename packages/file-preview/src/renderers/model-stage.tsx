import {
  Camera,
  Grid3x3,
  ImageUp,
  ListTree,
  Maximize,
  Minimize,
  RotateCcw,
  Ruler,
  SquareSplitHorizontal,
  UnfoldHorizontal,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { IconButton, Separator, Toolbar } from "../components/ui";
import { usePreview } from "../context";
import { useFullscreen } from "../hooks";
import { formatLabel } from "../labels";
import {
  type LengthUnit,
  ModelMeasuresPanel,
  ModelPartsPanel,
} from "./model-panels";
import {
  hiddenBodies,
  isolatePart,
  type ModelPart,
  togglePart,
} from "./model-parts";
import { explodedOffsets, looksOf, MARK_COLOR } from "./model-pose";
import {
  type ModelInput,
  type ModelMeasures,
  type ModelPick,
  type ModelSection,
  type OpenModel,
  openModel,
} from "./model-scene";
import type { Vec3 } from "./model-view";

// What the preview dialog's 3D view and the inline viewer share: one open
// model with its tools, parts list and measurements.

export type ModelStage = {
  mountRef: RefObject<HTMLElement | null>;
  model: OpenModel | null;
  error: unknown;
  wireframe: boolean;
  setWireframe: (on: boolean) => void;
  /** Rows switched off in the parts list. */
  hidden: ReadonlySet<string>;
  setHidden: (hidden: ReadonlySet<string>) => void;
  /** The row chosen in the list or in the model. */
  selected: string | null;
  setSelected: (id: string | null) => void;
  section: ModelSection | null;
  setSection: (section: ModelSection | null) => void;
  /** 0 to 2, or null while the exploded view is off. */
  exploded: number | null;
  setExploded: (amount: number | null) => void;
  measuring: boolean;
  setMeasuring: (on: boolean) => void;
  points: readonly Vec3[];
  clearPoints: () => void;
  /** Takes the point in the middle of the view. */
  pickCentre: () => void;
  unit: LengthUnit;
  setUnit: (unit: LengthUnit) => void;
  partsOpen: boolean;
  setPartsOpen: (open: boolean) => void;
  partsButtonRef: RefObject<HTMLButtonElement | null>;
  partsPanelId: string;
};

export type ModelStageOptions = {
  /** Part ids to draw in the marking colour. */
  marked?: readonly string[];
  /** Colours by part id, as "#rrggbb". */
  colors?: Readonly<Record<string, string>>;
  /** Opens the parts list along with the model. */
  startWithParts?: boolean;
};

const NO_POINTS: readonly Vec3[] = [];

/** Opens `input` in the stage's element; a new input replaces the old one. */
export function useModelStage(
  input: ModelInput | null,
  { marked, colors, startWithParts = false }: ModelStageOptions = {},
): ModelStage {
  const mountRef = useRef<HTMLElement>(null);
  const partsButtonRef = useRef<HTMLButtonElement>(null);
  const partsPanelId = useId();
  const [model, setModel] = useState<OpenModel | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [wireframe, setWireframe] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [section, setSection] = useState<ModelSection | null>(null);
  const [exploded, setExploded] = useState<number | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [points, setPoints] = useState(NO_POINTS);
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const [partsOpen, setPartsOpen] = useState(false);
  const startOpen = useRef(startWithParts);
  startOpen.current = startWithParts;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !input) return;
    const controller = new AbortController();
    let opened: OpenModel | null = null;
    setError(null);
    openModel(mount, input, controller.signal).then(
      (next) => {
        if (controller.signal.aborted) {
          next.dispose();
          return;
        }
        opened = next;
        setModel(next);
        if (startOpen.current && next.parts.length > 1) setPartsOpen(true);
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("file preview: the model could not be shown", reason);
        setError(reason ?? new Error("The model could not be shown."));
      },
    );
    return () => {
      controller.abort();
      opened?.dispose();
      setModel(null);
      setWireframe(false);
      setHidden(new Set());
      setSelected(null);
      setSection(null);
      setExploded(null);
      setMeasuring(false);
      setPoints(NO_POINTS);
      setPartsOpen(false);
    };
  }, [input]);

  useEffect(() => {
    if (!model) return;
    const looks = looksOf(model.chains, { marked, colors });
    for (const body of hiddenBodies(model.parts, hidden)) {
      const look = looks[body];
      if (look) look.hidden = true;
    }
    const chosen = model.parts.find((part) => part.id === selected);
    for (const body of chosen?.bodies ?? []) {
      const look = looks[body];
      if (look) look.color = MARK_COLOR;
    }
    model.setLooks(looks);
  }, [model, hidden, selected, marked, colors]);

  useEffect(() => {
    model?.setSection(section);
  }, [model, section]);

  const isExploded = exploded !== null;
  const wasExploded = useRef(false);
  useEffect(() => {
    if (!model || (!isExploded && !wasExploded.current)) return;
    const { min, max } = model.box;
    const middle = min.map((low, at) => (low + (max[at] ?? low)) / 2) as Vec3;
    model.setOffsets(
      isExploded
        ? explodedOffsets(
            model.bodies.map((body) => body.centre),
            middle,
            exploded ?? 0,
          )
        : null,
      // Dragging the slider moves the parts itself.
      isExploded !== wasExploded.current,
    );
    wasExploded.current = isExploded;
    // The points no longer lie on the parts.
    setPoints(NO_POINTS);
  }, [model, exploded, isExploded]);

  useEffect(() => {
    model?.setMarks(points);
  }, [model, points]);

  const take = useCallback(
    (pick: ModelPick | null) => {
      if (measuring) {
        if (!pick) return;
        setPoints((current) =>
          current.length === 1 ? [...current, pick.point] : [pick.point],
        );
        return;
      }
      if (!model || model.parts.length < 2) return;
      const part = pick
        ? model.parts.find(
            (row) => !row.group && row.bodies.includes(pick.body),
          )
        : null;
      setSelected(part?.id ?? null);
    },
    [model, measuring],
  );
  useEffect(() => {
    model?.onPick(take);
    return () => model?.onPick(null);
  }, [model, take]);

  return {
    mountRef,
    model,
    error,
    wireframe,
    setWireframe: (on) => {
      setWireframe(on);
      model?.setWireframe(on);
    },
    hidden,
    setHidden,
    selected,
    setSelected,
    section,
    setSection,
    exploded,
    setExploded,
    measuring,
    setMeasuring: (on) => {
      setMeasuring(on);
      setPoints(NO_POINTS);
    },
    points,
    clearPoints: () => setPoints(NO_POINTS),
    pickCentre: () => take(model?.pickCentre() ?? null),
    unit,
    setUnit,
    partsOpen,
    setPartsOpen,
    partsButtonRef,
    partsPanelId,
  };
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function baseName(name: string) {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || "model";
}

/** The model's tool row; `start` goes before the shared tools. */
export function ModelToolbar({
  stage,
  fileName,
  start,
  onUseModel,
}: {
  stage: ModelStage;
  fileName: string;
  start?: ReactNode;
  /** A tool needs the model to take the pointer. */
  onUseModel?: () => void;
}) {
  const { labels, rootRef, onCaptureThumbnail } = usePreview();
  const fullscreen = useFullscreen(rootRef);
  const [busy, setBusy] = useState(false);
  const { model } = stage;
  const ready = model !== null;

  const makeThumbnail = async () => {
    if (!model || !onCaptureThumbnail || busy) return;
    setBusy(true);
    try {
      const image = await model.captureThumbnail();
      if (image) await onCaptureThumbnail(image);
    } catch (error) {
      console.warn("file preview: the thumbnail could not be made", error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Toolbar
      more={
        <>
          <Separator />
          <IconButton
            label={labels.section}
            pressed={stage.section !== null}
            disabled={!ready}
            onClick={() =>
              stage.setSection(
                stage.section ? null : { axis: 0, at: 0.5, flip: false },
              )
            }
          >
            <SquareSplitHorizontal aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.measure}
            pressed={stage.measuring}
            disabled={!ready || !model?.measures.size}
            onClick={() => {
              const on = !stage.measuring;
              stage.setMeasuring(on);
              if (on) onUseModel?.();
            }}
          >
            <Ruler aria-hidden="true" />
          </IconButton>
          {model && model.parts.length > 1 ? (
            <IconButton
              label={labels.explode}
              pressed={stage.exploded !== null}
              onClick={() =>
                stage.setExploded(stage.exploded === null ? 0.5 : null)
              }
            >
              <UnfoldHorizontal aria-hidden="true" />
            </IconButton>
          ) : null}
          <IconButton
            label={labels.wireframe}
            pressed={stage.wireframe}
            disabled={!ready}
            onClick={() => stage.setWireframe(!stage.wireframe)}
          >
            <Grid3x3 aria-hidden="true" />
          </IconButton>
          <IconButton
            label={labels.saveImage}
            disabled={!ready}
            onClick={() => {
              void model?.capture().then((blob) => {
                if (blob) saveBlob(blob, `${baseName(fileName)}.png`);
              });
            }}
          >
            <Camera aria-hidden="true" />
          </IconButton>
          {onCaptureThumbnail ? (
            <IconButton
              label={labels.useAsThumbnail}
              disabled={!ready || busy}
              aria-busy={busy || undefined}
              onClick={() => void makeThumbnail()}
            >
              <ImageUp aria-hidden="true" />
            </IconButton>
          ) : null}
        </>
      }
    >
      {start}
      <IconButton
        label={labels.resetView}
        disabled={!ready}
        onClick={() => model?.resetView()}
      >
        <RotateCcw aria-hidden="true" />
      </IconButton>
      <IconButton
        label={fullscreen.active ? labels.exitFullScreen : labels.fullScreen}
        pressed={fullscreen.active}
        onClick={fullscreen.toggle}
      >
        {fullscreen.active ? (
          <Minimize aria-hidden="true" />
        ) : (
          <Maximize aria-hidden="true" />
        )}
      </IconButton>
      {model && model.parts.length > 1 ? (
        <IconButton
          ref={stage.partsButtonRef}
          label={labels.parts}
          pressed={stage.partsOpen}
          aria-controls={stage.partsOpen ? stage.partsPanelId : undefined}
          onClick={() => stage.setPartsOpen(!stage.partsOpen)}
        >
          <ListTree aria-hidden="true" />
        </IconButton>
      ) : null}
    </Toolbar>
  );
}

/** The box around a row's bodies. */
function detailsOf(model: OpenModel, part: ModelPart) {
  const low: Vec3 = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const high: Vec3 = [
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (const at of part.bodies) {
    const body = model.bodies[at];
    if (!body || body.triangles === 0) continue;
    for (const axis of [0, 1, 2] as const) {
      const half = body.size[axis] / 2;
      low[axis] = Math.min(low[axis], body.centre[axis] - half);
      high[axis] = Math.max(high[axis], body.centre[axis] + half);
    }
  }
  return {
    size: Number.isFinite(low[0])
      ? (high.map((value, axis) => value - (low[axis] ?? 0)) as Vec3)
      : null,
  };
}

/** The parts list over the open model, or what is chosen without it. */
export function ModelStageParts({ stage }: { stage: ModelStage }) {
  const { model, partsOpen, hidden, partsButtonRef } = stage;
  const { labels } = usePreview();
  if (!model) return null;
  const chosen = model.parts.find((part) => part.id === stage.selected);
  if (!partsOpen) {
    return chosen?.name ? (
      <p className="mfp-model-chosen" role="status">
        {formatLabel(labels.selectedPart, { name: chosen.name })}
      </p>
    ) : null;
  }
  return (
    <ModelPartsPanel
      id={stage.partsPanelId}
      parts={model.parts}
      hidden={hidden}
      selected={stage.selected}
      details={chosen && model.measures.size ? detailsOf(model, chosen) : null}
      unit={stage.unit}
      onSelect={(part) => stage.setSelected(part?.id ?? null)}
      onIsolate={(part) => stage.setHidden(isolatePart(model.parts, part))}
      onToggle={(part: ModelPart) =>
        stage.setHidden(togglePart(model.parts, hidden, part))
      }
      onShowAll={() => stage.setHidden(new Set())}
      onClose={() => {
        stage.setPartsOpen(false);
        partsButtonRef.current?.focus();
      }}
    />
  );
}

/** Size, area and volume; `given` (measured by the host) wins. */
export function ModelStageMeasures({
  stage,
  given,
}: {
  stage: ModelStage;
  given?: ModelMeasures | null;
}) {
  const measures = given?.size ? given : stage.model?.measures;
  return measures ? (
    <ModelMeasuresPanel
      measures={measures}
      unit={stage.unit}
      onUnitChange={stage.setUnit}
    />
  ) : null;
}

const STEP = Math.PI / 12;

/**
 * Arrow keys turn the model, + and - zoom, 0 resets; while measuring, Enter
 * takes the point in the middle.
 */
export function modelKeyDown(
  stage: ModelStage,
  event: KeyboardEvent<HTMLElement>,
) {
  const { model } = stage;
  if (!model || event.target !== event.currentTarget) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const actions: Record<string, () => void> = {
    ArrowLeft: () => model.turn(-STEP, 0),
    ArrowRight: () => model.turn(STEP, 0),
    ArrowUp: () => model.turn(0, -STEP),
    ArrowDown: () => model.turn(0, STEP),
    "+": () => model.zoom(1.25),
    "=": () => model.zoom(1.25),
    "-": () => model.zoom(0.8),
    "0": () => model.resetView(),
    ...(stage.measuring ? { Enter: stage.pickCentre } : {}),
  };
  const action = actions[event.key];
  if (!action) return;
  event.preventDefault();
  action();
}

export function useModelName(name: string): string {
  const { labels } = usePreview();
  return formatLabel(labels.modelKeys, { name });
}
