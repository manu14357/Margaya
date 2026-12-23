import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { LoadingState } from "./components/ui";
import { PreviewContext, type PreviewContextValue } from "./context";
import { detectFileType } from "./detect";
import { type FilePreviewLabels, resolveLabels } from "./labels";
import { previewLimitFor } from "./limits";
import { readSource, readWebModel } from "./load";
import {
  looksOf,
  type ModelCamera,
  type ModelPose,
  offsetsOf,
} from "./renderers/model-pose";
import {
  type ModelInput,
  NoWebGlError,
  type OpenModel,
  openModel,
} from "./renderers/model-scene";
import { type ShownPart, shownParts } from "./renderers/shown-parts";
import type { PreviewSource } from "./types";

// A model held in a pose the host gives: which parts are shown, see-through,
// hidden or marked, how far each is moved, and from where it is seen. The
// next pose moves there smoothly. For guided views such as work
// instructions; the reader can still turn the model.

export type PosedPart = {
  id: string;
  name: string;
  /** An assembly; its parts follow it with a larger `depth`. */
  group: boolean;
  depth: number;
};

export type ModelPoseHandle = {
  /** The view as it is now, to keep with a pose; null before it is shown. */
  getCamera: () => ModelCamera | null;
  /** Shows the whole model from the usual side. */
  resetView: () => void;
  /** A PNG of the view. */
  capture: () => Promise<Blob | null>;
};

export type ModelPoseViewerProps = {
  /** Keep it stable: a new `url` or web model reads the file again. */
  source: PreviewSource;
  /** Shown until the model is, and where 3D can't be drawn. */
  poster?: string | null;
  /** Keep it stable between renders that change nothing. */
  pose: ModelPose;
  /** Moves to a new pose; off jumps there. Default on. */
  animate?: boolean;
  /** What the picture shows, for screen readers. */
  label: string;
  onReady?: (parts: PosedPart[]) => void;
  /** The single parts with their size and place, for `compareParts`. */
  onParts?: (parts: ShownPart[]) => void;
  /** The model can't be shown here; `onReady` will not come. */
  onFailed?: () => void;
  /** A click on a part, or null beside the model. */
  onPickPart?: (partId: string | null) => void;
  labels?: Partial<FilePreviewLabels>;
  theme?: "light" | "dark";
  className?: string;
  ref?: Ref<ModelPoseHandle>;
};

const STEP = Math.PI / 12;

/** See `ModelPoseViewerProps`. Fills its parent's height. */
export function ModelPoseViewer({
  source,
  poster,
  pose,
  animate = true,
  label,
  onReady,
  onParts,
  onFailed,
  onPickPart,
  labels,
  theme = "light",
  className,
  ref,
}: ModelPoseViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLElement>(null);
  const [model, setModel] = useState<OpenModel | null>(null);
  const [failure, setFailure] = useState<"webgl" | "failed" | null>(null);
  const resolved = useMemo(() => resolveLabels(labels), [labels]);
  const latest = useRef({ source, onReady, onParts, onFailed, onPickPart });
  latest.current = { source, onReady, onParts, onFailed, onPickPart };
  const webUrl = source.webModel?.url;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the addresses name the file; a new source object for it must not read it again
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const controller = new AbortController();
    const { signal } = controller;
    let opened: OpenModel | null = null;
    setFailure(null);
    const run = async () => {
      const current = latest.current.source;
      const file = detectFileType(current);
      const input: ModelInput = webUrl
        ? {
            bytes: (await readWebModel(current, signal)).bytes,
            extension: "glb",
            source: current,
          }
        : {
            bytes: (
              await readSource(current, signal, {
                maxBytes: previewLimitFor(file).maxBytes,
              })
            ).bytes,
            extension: file.extension,
            source: current,
          };
      const next = await openModel(mount, input, signal);
      if (signal.aborted) {
        next.dispose();
        return;
      }
      opened = next;
      setModel(next);
      latest.current.onParts?.(shownParts(next));
      latest.current.onReady?.(
        next.parts.map(({ partId, name, group, depth }) => ({
          id: partId,
          name,
          group,
          depth,
        })),
      );
    };
    run().catch((error: unknown) => {
      if (signal.aborted) return;
      console.warn("file preview: the model could not be shown", error);
      setFailure(error instanceof NoWebGlError ? "webgl" : "failed");
      latest.current.onFailed?.();
    });
    return () => {
      controller.abort();
      opened?.dispose();
      setModel(null);
    };
  }, [source.url, webUrl]);

  // The first pose is there from the start; later ones are moved to.
  const posed = useRef<OpenModel | null>(null);
  useEffect(() => {
    if (!model) return;
    const slowly = animate && posed.current === model;
    posed.current = model;
    model.setLooks(looksOf(model.chains, pose));
    model.setOffsets(offsetsOf(model.chains, pose.offsets), slowly);
    if (pose.camera) model.setCamera(pose.camera, slowly);
  }, [model, pose, animate]);

  useEffect(() => {
    if (!model) return;
    model.onPick((pick) => {
      latest.current.onPickPart?.(
        pick ? (model.chains[pick.body]?.[0] ?? null) : null,
      );
    });
  }, [model]);

  useImperativeHandle(
    ref,
    () => ({
      getCamera: () => model?.getCamera() ?? null,
      resetView: () => model?.resetView(),
      capture: async () => (await model?.capture()) ?? null,
    }),
    [model],
  );

  const value = useMemo<PreviewContextValue>(
    () => ({ labels: resolved, theme, depth: 0, rootRef, inside: true }),
    [resolved, theme],
  );
  return (
    <PreviewContext.Provider value={value}>
      <div
        ref={rootRef}
        className={`mfp-root mfp-model-viewer${className ? ` ${className}` : ""}`}
        data-theme={theme}
        data-kind="model3d"
      >
        <div className="mfp-model-frame">
          <section
            ref={mountRef}
            className="mfp-model"
            data-theme={theme}
            aria-label={label}
            tabIndex={model ? 0 : -1}
            onKeyDown={(event) => {
              if (!model || event.target !== event.currentTarget) return;
              const actions: Record<string, () => void> = {
                ArrowLeft: () => model.turn(-STEP, 0),
                ArrowRight: () => model.turn(STEP, 0),
                ArrowUp: () => model.turn(0, -STEP),
                ArrowDown: () => model.turn(0, STEP),
                "+": () => model.zoom(1.25),
                "=": () => model.zoom(1.25),
                "-": () => model.zoom(0.8),
              };
              const action = actions[event.key];
              if (!action || event.ctrlKey || event.metaKey || event.altKey) {
                return;
              }
              event.preventDefault();
              action();
            }}
          />
          {!model && poster ? (
            <img className="mfp-model-poster" src={poster} alt="" />
          ) : null}
          {failure ? (
            <p
              className={
                poster ? "mfp-model-status" : "mfp-model-status mfp-center"
              }
              role="status"
            >
              {failure === "webgl"
                ? resolved.modelNoWebgl
                : resolved.modelFailed}
            </p>
          ) : model ? null : poster ? (
            <p className="mfp-model-status" role="status">
              {resolved.loadingModel}
            </p>
          ) : (
            <div className="mfp-overlay">
              <LoadingState label={resolved.loadingModel} />
            </div>
          )}
        </div>
      </div>
    </PreviewContext.Provider>
  );
}
