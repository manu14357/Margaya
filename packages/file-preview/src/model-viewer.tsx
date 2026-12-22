import { Rotate3d, TriangleAlert } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isCadExtension } from "./cad-formats";
import { IconButton, LoadingState } from "./components/ui";
import { PreviewContext, type PreviewContextValue } from "./context";
import { type DetectedFile, detectFileType } from "./detect";
import { useFullscreen } from "./hooks";
import { type FilePreviewLabels, formatLabel, resolveLabels } from "./labels";
import { formatBytes, previewLimitFor } from "./limits";
import { PreviewTooLargeError, readSource, readWebModel } from "./load";
import {
  type ModelInput,
  type ModelMeasures,
  NoWebGlError,
} from "./renderers/model-scene";
import {
  ModelStageMeasures,
  ModelStageParts,
  ModelToolbar,
  modelKeyDown,
  useModelName,
  useModelStage,
} from "./renderers/model-stage";
import { ModelStageTools } from "./renderers/model-tools";
import { type ShownPart, shownParts } from "./renderers/shown-parts";
import type { PreviewSource } from "./types";

// A 3D model as part of a page: a picture at once, the model itself when the
// reader gets near it, and the page's own scrolling until they choose the
// model. The file preview shows the same models one at a time in a dialog.

export type ModelViewerProps = {
  /**
   * The file, and its converted model when there is one (`webModel`). Give
   * the viewer another `key` for another file.
   */
  source: PreviewSource;
  /** A picture of the model, shown until the model itself is. */
  poster?: string | null;
  /** The host is still converting the file: its model may come any moment. */
  preparing?: boolean;
  /** Measured by the host; otherwise measured from what is shown. */
  measures?: ModelMeasures | null;
  labels?: Partial<FilePreviewLabels>;
  theme?: "light" | "dark";
  /** Host controls placed at the end of the tool row. */
  toolbarEnd?: ReactNode;
  onCaptureThumbnail?: (image: Blob) => void | Promise<void>;
  /** Part ids to draw in the marking colour; keep the array stable. */
  marked?: readonly string[];
  /** Colours by part id, as "#rrggbb"; keep the object stable. */
  colors?: Readonly<Record<string, string>>;
  /** Opens the parts list along with the model. */
  startWithParts?: boolean;
  /** The parts of the model on screen, once it is. */
  onParts?: (parts: ShownPart[]) => void;
  className?: string;
};

/**
 * How long a conversion may take before the file is read here as well. Only
 * CAD and large files wait: reading a small mesh here is as quick.
 */
export const PREPARING_PATIENCE_MS = 4000;
const QUICK_MESH_BYTES = 8 * 1024 * 1024;

type Loading =
  | { status: "waiting" }
  | { status: "ready"; input: ModelInput }
  | { status: "failed"; message: "failed" | "too-large" };

/** True from the moment the element first comes near the screen. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near, ref]);
  return near;
}

/**
 * The bytes to show: the converted model, else the file itself, read here
 * when it is small enough. While the host is converting, the file waits a
 * little for the (much faster) converted model; whichever comes first stays.
 */
function useModelBytes(
  source: PreviewSource,
  file: DetectedFile,
  near: boolean,
  preparing: boolean,
  /** What turned out not to draw: the converted model, the file. */
  broken: { web: boolean; raw: boolean },
): Loading {
  const [state, setState] = useState<Loading>({ status: "waiting" });
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const webUrl = broken.web ? undefined : source.webModel?.url;
  const limit = previewLimitFor(file).maxBytes;
  const tooLarge = source.size !== undefined && source.size > limit;
  const slow =
    isCadExtension(file.extension) || (source.size ?? 0) > QUICK_MESH_BYTES;
  const done = state.status === "ready" && !broken.web && !broken.raw;

  useEffect(() => {
    // What is on screen stays: a later model would only flicker.
    if (!near || done) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = async (): Promise<Loading> => {
      const current = sourceRef.current;
      if (webUrl) {
        try {
          const { bytes } = await readWebModel(current, signal);
          return {
            status: "ready",
            input: { bytes, extension: "glb", source: current },
          };
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      // Only the host can still show this one.
      if (tooLarge || broken.raw) {
        return preparing
          ? { status: "waiting" }
          : { status: "failed", message: tooLarge ? "too-large" : "failed" };
      }
      if (preparing && slow) {
        await new Promise((resolve) => {
          setTimeout(resolve, PREPARING_PATIENCE_MS);
        });
        signal.throwIfAborted();
      }
      const { bytes } = await readSource(current, signal, { maxBytes: limit });
      return {
        status: "ready",
        input: { bytes, extension: file.extension, source: current },
      };
    };
    run().then(
      (next) => {
        if (!signal.aborted) setState(next);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        console.warn("file preview: could not read the model", error);
        setState({
          status: "failed",
          message:
            error instanceof PreviewTooLargeError ? "too-large" : "failed",
        });
      },
    );
    return () => controller.abort();
  }, [
    near,
    done,
    webUrl,
    preparing,
    tooLarge,
    slow,
    broken.raw,
    limit,
    file.extension,
  ]);

  return state;
}

function Viewer({
  source,
  poster,
  preparing = false,
  measures,
  theme,
  marked,
  colors,
  startWithParts,
  onParts,
}: Omit<
  ModelViewerProps,
  "labels" | "toolbarEnd" | "onCaptureThumbnail" | "className"
>) {
  const { labels, rootRef } = useContext(PreviewContext);
  const file = useMemo(
    () => detectFileType({ name: source.name, mimeType: source.mimeType }),
    [source.name, source.mimeType],
  );
  const near = useNear(rootRef);
  const [broken, setBroken] = useState({ web: false, raw: false });
  const loading = useModelBytes(source, file, near, preparing, broken);
  const input = loading.status === "ready" ? loading.input : null;
  const stage = useModelStage(input, { marked, colors, startWithParts });
  const { model, error } = stage;
  const [active, setActive] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const fullscreen = useFullscreen(rootRef);
  const name = useModelName(source.name);

  // A converted model that doesn't draw leaves the file itself, and a file
  // that doesn't draw leaves the host's conversion, while one may come.
  const onWebModel =
    input?.extension === "glb" && (file.extension !== "glb" || broken.raw);
  useEffect(() => {
    if (!error || error instanceof NoWebGlError) return;
    setBroken((current) =>
      onWebModel ? { ...current, web: true } : { ...current, raw: true },
    );
  }, [error, onWebModel]);

  const onPartsRef = useRef(onParts);
  onPartsRef.current = onParts;
  useEffect(() => {
    if (model) onPartsRef.current?.(shownParts(model));
  }, [model]);

  const interactive = active || fullscreen.active;
  useEffect(() => {
    model?.setInteractive(interactive);
  }, [model, interactive]);
  // Chosen until the reader goes elsewhere.
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setActive(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [active, rootRef]);

  const choose = (on: boolean) => {
    setActive(on);
    if (on) stage.mountRef.current?.focus({ preventScroll: true });
  };
  // Not the file's fault, and nothing another try would change.
  const undrawable = error instanceof NoWebGlError;
  const failed =
    !model &&
    !undrawable &&
    (loading.status === "failed" ||
      (error !== null && !(onWebModel && !broken.raw) && !preparing));
  const showPoster = !model && poster && !posterFailed;
  const message =
    loading.status === "failed" && loading.message === "too-large"
      ? formatLabel(labels.tooLarge, {
          size: formatBytes(previewLimitFor(file).maxBytes),
        })
      : labels.modelFailed;

  return (
    <>
      <ModelToolbar
        stage={stage}
        fileName={source.name}
        onUseModel={() => choose(true)}
        start={
          <IconButton
            label={labels.modelRotate}
            pressed={interactive}
            disabled={!model || fullscreen.active}
            onClick={() => choose(!active)}
          >
            <Rotate3d aria-hidden="true" />
          </IconButton>
        }
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape gives the page its scrolling back; the section takes the keys */}
      <div
        className="mfp-model-frame"
        data-active={interactive || undefined}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !active) return;
          event.preventDefault();
          event.stopPropagation();
          setActive(false);
        }}
      >
        <section
          ref={stage.mountRef}
          className="mfp-model"
          data-theme={theme}
          aria-label={name}
          tabIndex={model ? 0 : -1}
          onKeyDown={(event) => modelKeyDown(stage, event)}
        />
        {showPoster ? (
          <img
            className="mfp-model-poster"
            src={poster}
            alt=""
            decoding="async"
            onError={() => setPosterFailed(true)}
          />
        ) : null}
        {model && !interactive ? (
          <button
            type="button"
            className="mfp-model-activate"
            onClick={() => choose(true)}
          >
            <span className="mfp-model-hint">
              <Rotate3d aria-hidden="true" />
              {labels.modelActivate}
            </span>
          </button>
        ) : null}
        {undrawable ? (
          <p
            className={
              showPoster ? "mfp-model-status" : "mfp-model-status mfp-center"
            }
            role="status"
          >
            {labels.modelNoWebgl}
          </p>
        ) : failed ? (
          <p
            className={
              showPoster ? "mfp-model-status" : "mfp-model-status mfp-center"
            }
            role="alert"
          >
            <TriangleAlert aria-hidden="true" />
            {message}
          </p>
        ) : model ? null : showPoster ? (
          <p className="mfp-model-status" role="status">
            {preparing && !source.webModel
              ? labels.preparingModel
              : labels.loadingModel}
          </p>
        ) : (
          <div className="mfp-overlay">
            <LoadingState
              label={
                preparing && !source.webModel
                  ? labels.preparingModel
                  : labels.loadingModel
              }
            />
          </div>
        )}
        {interactive && stage.measuring ? (
          <span className="mfp-model-cross" aria-hidden="true" />
        ) : null}
        <ModelStageTools stage={stage} />
        <ModelStageParts stage={stage} />
      </div>
      <ModelStageMeasures stage={stage} given={measures} />
    </>
  );
}

/** See `ModelViewerProps`. Fills its parent's height. */
export function ModelViewer({
  labels,
  theme = "light",
  toolbarEnd,
  onCaptureThumbnail,
  className,
  ...viewer
}: ModelViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const resolved = useMemo(() => resolveLabels(labels), [labels]);
  const value = useMemo<PreviewContextValue>(
    () => ({
      labels: resolved,
      theme,
      depth: 0,
      toolbarEnd,
      onCaptureThumbnail,
      rootRef,
      inside: true,
    }),
    [resolved, theme, toolbarEnd, onCaptureThumbnail],
  );
  return (
    <PreviewContext.Provider value={value}>
      <div
        ref={rootRef}
        className={`mfp-root mfp-model-viewer${className ? ` ${className}` : ""}`}
        data-theme={theme}
        data-kind="model3d"
      >
        <Viewer {...viewer} theme={theme} />
      </div>
    </PreviewContext.Provider>
  );
}
