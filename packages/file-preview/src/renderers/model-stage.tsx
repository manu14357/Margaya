import {
  Camera,
  Grid3x3,
  ImageUp,
  ListTree,
  Maximize,
  Minimize,
  RotateCcw,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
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
import { hiddenBodies, type ModelPart, togglePart } from "./model-parts";
import {
  type ModelInput,
  type ModelMeasures,
  type OpenModel,
  openModel,
} from "./model-scene";

// What the preview dialog's 3D view and the inline viewer share: one open
// model with its tools, parts list and measurements.

export type ModelStage = {
  mountRef: RefObject<HTMLElement | null>;
  model: OpenModel | null;
  error: unknown;
  wireframe: boolean;
  setWireframe: (on: boolean) => void;
  hidden: ReadonlySet<string>;
  setHidden: (hidden: ReadonlySet<string>) => void;
  partsOpen: boolean;
  setPartsOpen: (open: boolean) => void;
  partsButtonRef: RefObject<HTMLButtonElement | null>;
  partsPanelId: string;
};

/** Opens `input` in the stage's element; a new input replaces the old one. */
export function useModelStage(input: ModelInput | null): ModelStage {
  const mountRef = useRef<HTMLElement>(null);
  const partsButtonRef = useRef<HTMLButtonElement>(null);
  const partsPanelId = useId();
  const [model, setModel] = useState<OpenModel | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [wireframe, setWireframe] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [partsOpen, setPartsOpen] = useState(false);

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
      setPartsOpen(false);
    };
  }, [input]);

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
    setHidden: (next) => {
      setHidden(next);
      model?.setHiddenBodies(hiddenBodies(model.parts, next));
    },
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
}: {
  stage: ModelStage;
  fileName: string;
  start?: ReactNode;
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
      {fullscreen.supported ? (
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
      ) : null}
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

/** The parts list over the open model. */
export function ModelStageParts({ stage }: { stage: ModelStage }) {
  const { model, partsOpen, hidden, partsButtonRef } = stage;
  if (!model || !partsOpen) return null;
  return (
    <ModelPartsPanel
      id={stage.partsPanelId}
      parts={model.parts}
      hidden={hidden}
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
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const measures = given?.size ? given : stage.model?.measures;
  return measures ? (
    <ModelMeasuresPanel
      measures={measures}
      unit={unit}
      onUnitChange={setUnit}
    />
  ) : null;
}

const STEP = Math.PI / 12;

/** Arrow keys turn the model, + and - zoom, 0 resets. */
export function modelKeyDown(
  model: OpenModel | null,
  event: KeyboardEvent<HTMLElement>,
) {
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
