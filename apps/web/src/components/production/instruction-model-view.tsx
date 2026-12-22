import {
  type ModelPoseHandle,
  ModelPoseViewer,
  type PreviewSource,
} from "@margaya/file-preview";
import { RotateCcw, Scan } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import { Button } from "@/components/ui/button";
import type { InstructionStepModel } from "@/fetchers/production/instructions";
import { cn } from "@/lib/cn";
import { stepPose } from "@/lib/instruction-model";
import {
  modelViewerSource,
  recordPreviewFile,
} from "@/lib/record-files/preview";

// A step's 3D view in the player and on the floor. The model and the step's
// picture are read once per session and kept in memory, so the next steps,
// a replay and a lost connection all work from what was read.

/** Larger models are read from the server each time. */
const MAX_HELD_BYTES = 150 * 1024 * 1024;
const held = new Map<string, Promise<string | null>>();

/** A local address for the bytes at `url`; null when they can't be read. */
export function holdFile(url: string, size = 0): Promise<string | null> {
  if (size > MAX_HELD_BYTES) return Promise.resolve(null);
  let found = held.get(url);
  if (!found) {
    found = fetch(url, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        return blob.size > MAX_HELD_BYTES ? null : URL.createObjectURL(blob);
      })
      .catch(() => {
        // Tried again the next time, once the connection is back.
        held.delete(url);
        return null;
      });
    held.set(url, found);
  }
  return found;
}

type ModelFile = InstructionStepModel["file"];

/** The addresses a step's 3D view reads: the web model, or else the file. */
function addressesOf(file: ModelFile) {
  const preview = recordPreviewFile(file);
  if (!preview) return null;
  return {
    preview,
    read: preview.webModelUrl ?? preview.url,
    web: Boolean(preview.webModelUrl),
  };
}

/** Reads the models and pictures of these steps ahead, for going offline. */
export function holdStepModels(
  models: ReadonlyArray<InstructionStepModel | null>,
) {
  for (const model of models) {
    if (!model) continue;
    const found = addressesOf(model.file);
    if (found) void holdFile(found.read, found.web ? 0 : model.file.size);
    const still = model.still && recordPreviewFile(model.still);
    if (still) void holdFile(still.url);
  }
}

/** The source for the viewer once it is held, or the server's when not. */
function useHeldSource(file: ModelFile): PreviewSource | null | undefined {
  const found = useMemo(() => addressesOf(file), [file]);
  const [source, setSource] = useState<PreviewSource | null | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!found) {
      setSource(null);
      return;
    }
    let live = true;
    const base = modelViewerSource(found.preview);
    void holdFile(found.read, found.web ? 0 : file.size).then((local) => {
      if (!live) return;
      if (!local) setSource(base);
      else if (found.web) setSource({ ...base, webModel: { url: local } });
      else setSource({ ...base, url: local, credentials: "omit" });
    });
    return () => {
      live = false;
    };
  }, [found, file.size]);
  return source;
}

function useHeldPicture(url: string | null) {
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    setLocal(null);
    if (!url) return;
    let live = true;
    void holdFile(url).then((found) => live && setLocal(found));
    return () => {
      live = false;
    };
  }, [url]);
  return local ?? url;
}

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function StepModelView({
  model,
  title,
  className,
}: {
  model: InstructionStepModel;
  title: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  const source = useHeldSource(model.file);
  const stillUrl = useHeldPicture(
    (model.still && recordPreviewFile(model.still)?.url) ?? null,
  );
  const posterUrl = recordPreviewFile(model.file)?.posterUrl ?? null;
  const moves = model.move !== null && !reducedMotion();
  const [phase, setPhase] = useState<"start" | "end">(moves ? "start" : "end");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // A new pose object takes the saved camera again.
  const [round, setRound] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round asks for the same pose again
  const pose = useMemo(() => stepPose(model, phase), [model, phase, round]);
  const viewer = useRef<ModelPoseHandle>(null);

  // Held away first, then moved in; a replay does the same again.
  useEffect(() => {
    if (!ready || phase !== "start") return;
    const timer = window.setTimeout(() => setPhase("end"), 400);
    return () => window.clearTimeout(timer);
  }, [ready, phase]);

  const still = stillUrl ?? posterUrl;
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className="relative h-[32dvh] w-full overflow-hidden rounded-md border border-border bg-muted/40 sm:h-[42dvh] lg:h-[calc(100dvh-17rem)]">
        {failed || source === null ? (
          still ? (
            <img
              src={still}
              alt={t("production:instructions.model.still", { title })}
              className="size-full object-contain"
            />
          ) : (
            <p className="flex size-full items-center justify-center p-4 text-center text-base text-muted-foreground">
              {t("production:instructions.model.unavailable")}
            </p>
          )
        ) : source ? (
          <ModelPoseViewer
            ref={viewer}
            source={source}
            poster={still}
            pose={pose}
            animate={phase === "end" && moves}
            label={t("production:instructions.model.label", { title })}
            labels={labels}
            theme={theme}
            onReady={() => setReady(true)}
            onFailed={() => setFailed(true)}
          />
        ) : still ? (
          <img src={still} alt="" className="size-full object-contain" />
        ) : null}
      </div>
      {ready && !failed && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {model.move && (
            <Button
              variant="outline"
              className="h-12 text-base sm:h-12 sm:text-base"
              onClick={() => {
                setPhase("start");
                setRound((n) => n + 1);
              }}
            >
              <RotateCcw aria-hidden />
              {t("production:instructions.model.replay")}
            </Button>
          )}
          <Button
            variant="outline"
            className="h-12 text-base sm:h-12 sm:text-base"
            onClick={() => {
              setPhase("end");
              setRound((n) => n + 1);
              if (!model.camera) viewer.current?.resetView();
            }}
          >
            <Scan aria-hidden />
            {t("production:instructions.model.resetView")}
          </Button>
        </div>
      )}
    </div>
  );
}
