import { useMemo } from "react";
import { cadFormatOf } from "../cad-formats";
import { FileCard, LoadingState, Notice, Toolbar } from "../components/ui";
import { usePreview } from "../context";
import type { RendererProps } from "../types";
import { type ModelInput, NoWebGlError } from "./model-scene";
import {
  ModelStageMeasures,
  ModelStageParts,
  ModelToolbar,
  modelKeyDown,
  useModelName,
  useModelStage,
} from "./model-stage";
import { ModelStageTools } from "./model-tools";

/**
 * STL, OBJ, PLY, 3MF, GLB, GLTF and CAD (STEP, IGES, BREP) models: orbit
 * controls, the camera fitted to the model, soft lighting, a wireframe
 * toggle and "save image", with the parts list and the measurements. A
 * model the host converted (`source.webModel`) is shown instead of the file.
 * Otherwise STL, OBJ and PLY are parsed in a Web Worker so large files don't
 * freeze the page, and CAD files go through a geometry kernel in a worker of
 * their own. glTF may be Draco- or meshopt-compressed. Files a .gltf
 * references by path are not available here; embedded and binary models
 * work.
 */
export default function Model3dRenderer({
  source,
  file,
  bytes,
  webModel,
}: RendererProps) {
  const { labels, theme } = usePreview();
  const extension = webModel ? "glb" : file.extension;
  const isCad = cadFormatOf(extension) !== null;
  // The caller's key restarts this renderer for another file.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source object for the same file must not reload it
  const input = useMemo<ModelInput | null>(
    () => (bytes ? { bytes, extension, source } : null),
    [bytes, extension],
  );
  const stage = useModelStage(input);
  const name = useModelName(source.name);

  if (stage.error instanceof NoWebGlError) {
    return (
      <>
        <Toolbar />
        {source.poster ? (
          <div className="mfp-model">
            <img className="mfp-model-poster" src={source.poster} alt={name} />
          </div>
        ) : null}
        <FileCard
          name={source.name}
          size={source.size}
          message={labels.modelNoWebgl}
        />
      </>
    );
  }
  if (stage.error) {
    if (!isCad) throw new Error("The model could not be shown.");
    return (
      <>
        <Toolbar />
        <FileCard
          name={source.name}
          size={source.size}
          tone="error"
          title={labels.errorTitle}
          message={labels.cadFailed}
        />
      </>
    );
  }

  return (
    <div className="mfp-fill">
      <ModelToolbar stage={stage} fileName={source.name} />
      <Notice>{labels.modelHint}</Notice>
      <section
        ref={stage.mountRef}
        className="mfp-model"
        data-theme={theme}
        aria-label={name}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the 3D view takes the arrow keys
        tabIndex={0}
        onKeyDown={(event) => modelKeyDown(stage, event)}
      >
        {stage.model ? null : (
          <div className="mfp-overlay">
            <LoadingState label={isCad ? labels.readingCad : undefined} />
          </div>
        )}
        {stage.measuring ? (
          <span className="mfp-model-cross" aria-hidden="true" />
        ) : null}
        <ModelStageTools stage={stage} />
        <ModelStageParts stage={stage} />
        <ModelStageMeasures stage={stage} />
      </section>
    </div>
  );
}
