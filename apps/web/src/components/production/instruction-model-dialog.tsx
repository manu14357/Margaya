import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  type ModelPoseHandle,
  ModelPoseViewer,
  type PosedPart,
  type ShownPart,
} from "@margaya/file-preview";
import { Camera, Play, Sparkles, Upload, X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import {
  errorText,
  OptionSelect,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogPortal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import type {
  InstructionStep,
  InstructionStepModelInput,
} from "@/fetchers/production/instructions";
import { useUploadRecordFile } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useInterferenceCheck } from "@/hooks/queries/geometry/use-geometry";
import { useItemBom } from "@/hooks/queries/item-method/use-item-methods";
import {
  useCopyItemModel,
  useStepMutations,
} from "@/hooks/queries/production/use-instructions";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { cn } from "@/lib/cn";
import {
  type BomLineRef,
  type Coverage as CoverageReport,
  type CoveredStep,
  coverage,
  type MoveSuggestion,
  partName,
  partSteps,
  partsUnder,
  type StepView,
  stepPose,
  suggestMoves,
  type Vec3,
} from "@/lib/instruction-model";
import {
  isModelFile,
  modelFilesOf,
  modelViewerSource,
  recordPreviewFile,
} from "@/lib/record-files/preview";
import { toast } from "@/lib/toast";
import { InstructionOrderPanel } from "./instruction-order-panel";

// Writing a step's 3D view by hand: which parts it is about, what stays
// see-through or hidden, from where it is seen, and how its parts come in.

type PartState = "step" | "ghosted" | "hidden" | "normal";

const EMPTY_VIEW: StepView = {
  shown: [],
  ghosted: [],
  hidden: [],
  camera: null,
  move: null,
};

const AXES: Array<{ value: string; direction: Vec3 }> = [
  { value: "+z", direction: [0, 0, 1] },
  { value: "-z", direction: [0, 0, -1] },
  { value: "+y", direction: [0, 1, 0] },
  { value: "-y", direction: [0, -1, 0] },
  { value: "+x", direction: [1, 0, 0] },
  { value: "-x", direction: [-1, 0, 0] },
];

// The web model's root turns the file -90° about X: file Z is the view's Y.
const fileAxes = ([x, y, z]: Vec3): Vec3 => [x, z === 0 ? 0 : -z, y];

const axisOf = (direction: readonly number[]) =>
  AXES.find((axis) =>
    axis.direction.every((v, i) => Math.abs(v - (direction[i] ?? 0)) < 1e-6),
  )?.value ?? null;

const viewOf = (step: InstructionStep): StepView =>
  step.model
    ? {
        shown: step.model.shown,
        ghosted: step.model.ghosted,
        hidden: step.model.hidden,
        camera: step.model.camera,
        move: step.model.move,
      }
    : EMPTY_VIEW;

const covered = (steps: readonly InstructionStep[]): CoveredStep[] =>
  steps.map((step, index) => ({
    id: step.id,
    number: index + 1,
    view: step.model,
  }));

export function InstructionModelDialog({
  workspaceId,
  instructionId,
  versionId,
  itemId,
  steps,
  step,
  onClose,
}: {
  workspaceId: string;
  instructionId: string;
  versionId: string;
  itemId: string | null;
  steps: readonly InstructionStep[];
  step: InstructionStep;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  const fileRef = {
    workspaceId,
    recordType: "work_instruction",
    recordId: instructionId,
  };
  const files = useRecordFiles(fileRef);
  const itemFiles = useRecordFiles(
    { workspaceId, recordType: "item", recordId: itemId ?? "" },
    Boolean(itemId),
  );
  const bom = useItemBom(workspaceId, itemId ?? "", { depth: 1 }, !!itemId);
  const upload = useUploadRecordFile(fileRef);
  const copy = useCopyItemModel({ workspaceId, instructionId });
  const mutate = useStepMutations({ workspaceId, instructionId, versionId });
  const models = modelFilesOf(files.data?.files);
  const itemModels = modelFilesOf(itemFiles.data?.files);
  const number = steps.findIndex((one) => one.id === step.id) + 1;
  const earlier = steps.slice(0, Math.max(0, number - 1)).reverse();

  const [fileId, setFileId] = useState<string | null>(
    () =>
      step.model?.file.id ??
      earlier.find((one) => one.model)?.model?.file.id ??
      null,
  );
  const file =
    models.find((one) => one.id === fileId) ??
    (fileId === null ? models[0] : undefined);
  const [view, setView] = useState<StepView>(() => viewOf(step));
  const [parts, setParts] = useState<PosedPart[]>([]);
  const [boxes, setBoxes] = useState<ShownPart[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<"start" | "end">("end");
  const [hint, setHint] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const viewer = useRef<ModelPoseHandle>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  // The service checks real shapes once it has read the model's parts.
  const geometry = file?.model?.geometry;
  const preview = file ? recordPreviewFile(file) : null;
  // The service answers in the file's own axes (Z up), which its web model
  // only turns Y up for the viewer.
  const modelId =
    geometry?.status === "ready" && geometry.hasParts && preview?.webModelUrl
      ? geometry.id
      : null;
  const interference = useInterferenceCheck(modelId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the addresses name the file
  const source = useMemo(
    () => (preview ? modelViewerSource(preview) : null),
    [preview?.url, preview?.webModelUrl],
  );
  const pose = useMemo(() => stepPose(view, phase), [view, phase]);
  const stateOf = (partId: string): PartState =>
    view.hidden.includes(partId)
      ? "hidden"
      : view.ghosted.includes(partId)
        ? "ghosted"
        : view.shown.includes(partId)
          ? "step"
          : "normal";

  const setState = (ids: Iterable<string>, state: PartState) => {
    const chosen = new Set(ids);
    setView((current) => {
      const keep = (list: readonly string[]) =>
        list.filter((one) => !chosen.has(one));
      const add = (list: readonly string[], target: PartState) =>
        state === target ? [...keep(list), ...chosen] : keep(list);
      const shown = add(current.shown, "step");
      return {
        ...current,
        shown,
        ghosted: add(current.ghosted, "ghosted"),
        hidden: add(current.hidden, "hidden"),
        move: current.move ? { ...current.move, partIds: shown } : null,
      };
    });
    setChecked(new Set());
  };

  // Earlier steps' parts stay as they are, later ones are not there yet.
  const fromOrder = () => {
    const others = covered(steps).filter((one) => one.id !== step.id);
    const used = partSteps(parts, others);
    const own = partsUnder(parts, view.shown);
    const later = [...used]
      .filter(
        ([partId, numbers]) =>
          !own.has(partId) &&
          numbers.length > 0 &&
          numbers.every((n) => n > number),
      )
      .map(([partId]) => partId);
    setView((current) => ({ ...current, ghosted: [], hidden: later }));
  };

  const moving = partsUnder(parts, view.shown);
  const suggest = async () => {
    if (moving.size === 0) {
      setHint(t("production:instructions.model.pickFirst"));
      return;
    }
    const hidden = partsUnder(parts, view.hidden);
    const inPlace = new Set(
      boxes.map((box) => box.id).filter((one) => !hidden.has(one)),
    );
    const ranked = suggestMoves(boxes, moving, inPlace);
    let chosen: MoveSuggestion | undefined = ranked[0];
    let checkedByService = false;
    if (modelId) {
      for (const candidate of ranked.slice(0, 3)) {
        try {
          const answer = await interference.mutateAsync({
            motion: {
              partIds: [...view.shown],
              direction: fileAxes(candidate.direction),
              distanceMm: candidate.distanceMm,
            },
          });
          checkedByService = true;
          if (answer.contacts.length === 0) {
            chosen = { ...candidate, free: true };
            break;
          }
          if (candidate === ranked[0]) chosen = { ...candidate, free: false };
        } catch {
          // Without the service the boxes decide.
          break;
        }
      }
    }
    if (!chosen) return;
    const move = chosen;
    setView((current) => ({
      ...current,
      move: {
        partIds: [...current.shown],
        direction: move.direction,
        distanceMm: move.distanceMm,
      },
    }));
    setHint(
      move.free
        ? checkedByService
          ? t("production:instructions.model.suggestChecked")
          : t("production:instructions.model.suggestBoxes")
        : t("production:instructions.model.suggestBlocked"),
    );
    play();
  };

  const play = () => {
    setPhase("start");
    window.setTimeout(() => setPhase("end"), 400);
  };

  const save = async () => {
    if (!file) return;
    try {
      let stillFileId: string | null = null;
      const picture = failed ? null : await viewer.current?.capture();
      if (picture) {
        const saved = await upload.mutateAsync({
          file: picture,
          name: t("production:instructions.model.stillName", { number }),
        });
        stillFileId = saved.id;
      }
      const model: InstructionStepModelInput = {
        fileId: file.id,
        stillFileId,
        shown: [...view.shown],
        ghosted: [...view.ghosted],
        hidden: [...view.hidden],
        camera: view.camera
          ? {
              position: view.camera.position as Vec3,
              target: view.camera.target as Vec3,
            }
          : null,
        move:
          view.move && view.move.partIds.length > 0
            ? {
                partIds: [...view.move.partIds],
                direction: view.move.direction as Vec3,
                distanceMm: view.move.distanceMm,
              }
            : null,
      };
      await mutate.update.mutateAsync({ stepId: step.id, patch: { model } });
      toast.success(t("production:instructions.model.saved"));
      onClose();
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.actions.failed")),
      );
    }
  };

  const remove = () =>
    mutate.update.mutate(
      { stepId: step.id, patch: { model: null } },
      {
        onSuccess: () => {
          toast.success(t("production:instructions.model.removed"));
          onClose();
        },
        onError: (caught) =>
          toast.error(
            errorText(caught, t("production:instructions.actions.failed")),
          ),
      },
    );

  const addFiles = async (picked: File[]) => {
    const wanted = picked.find((one) => isModelFile({ name: one.name }));
    if (!wanted) {
      toast.error(t("production:instructions.model.notModel"));
      return;
    }
    try {
      const saved = await upload.mutateAsync({ file: wanted });
      setFileId(saved.id);
    } catch (caught) {
      toast.error(
        errorText(caught, t("production:instructions.actions.failed")),
      );
    }
  };

  const fromItem = itemModels.find(
    (one) => !models.some((own) => own.fileName === one.fileName),
  );
  const lines = (bom.data?.nodes ?? []).filter((node) => node.level === 1);
  const withThis = covered(steps).map((one) =>
    one.id === step.id ? { ...one, view } : one,
  );
  const report = coverage(parts, withThis, lines);
  // Only views on the open file name its parts; this step's unsaved view
  // counts as it stands.
  const orderSteps = steps.map((one) => {
    const own = one.id === step.id;
    const shown = own ? view : one.model;
    const onFile = own ? Boolean(file) : one.model?.file.id === file?.id;
    return {
      id: one.id,
      title: one.title,
      partIds:
        shown && onFile
          ? [...shown.shown, ...(shown.move?.partIds ?? [])]
          : null,
    };
  });
  const busy = upload.isPending || mutate.update.isPending;

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && onClose()}>
      <DialogPortal>
        <DialogPrimitive.Popup
          data-slot="instruction-model-dialog"
          className="fixed inset-0 z-(--z-overlay) flex h-dvh flex-col bg-background text-foreground outline-none"
        >
          <header className="flex shrink-0 items-center gap-2 border-border border-b bg-card px-2 py-2 sm:px-4">
            <DialogPrimitive.Close
              aria-label={t("production:instructions.player.close")}
              render={<Button variant="ghost" size="icon" />}
            >
              <X aria-hidden />
            </DialogPrimitive.Close>
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate font-semibold text-base">
                {t("production:instructions.model.title", { number })}
              </DialogPrimitive.Title>
              <p className="truncate text-muted-foreground text-sm">
                {step.title}
              </p>
            </div>
            {step.model && (
              <Button variant="ghost" disabled={busy} onClick={remove}>
                {t("production:instructions.model.remove")}
              </Button>
            )}
            <Button loading={busy} disabled={!file} onClick={() => void save()}>
              {t("production:instructions.model.save")}
            </Button>
          </header>
          <div className="grid min-h-0 flex-1 grid-rows-[minmax(14rem,45dvh)_1fr] lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-1">
            <div className="relative min-h-0 bg-muted/40">
              {source ? (
                <ModelPoseViewer
                  key={source.url}
                  ref={viewer}
                  source={source}
                  poster={preview?.posterUrl ?? null}
                  pose={pose}
                  animate={phase === "end"}
                  label={step.title}
                  labels={labels}
                  theme={theme}
                  onReady={(found) => {
                    setFailed(false);
                    setParts(found);
                  }}
                  onParts={setBoxes}
                  onFailed={() => setFailed(true)}
                  onPickPart={(partId) =>
                    partId &&
                    setChecked((current) => {
                      const next = new Set(current);
                      if (next.has(partId)) next.delete(partId);
                      else next.add(partId);
                      return next;
                    })
                  }
                />
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <p className="max-w-sm text-muted-foreground text-sm">
                    {files.isPending
                      ? t("production:instructions.model.loading")
                      : t("production:instructions.model.noModel")}
                  </p>
                </div>
              )}
            </div>
            <div className="flex min-h-0 flex-col overflow-y-auto border-border border-t lg:border-t-0 lg:border-s">
              <div className="space-y-3 border-border border-b p-4">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-file`}>
                    {t("production:instructions.model.file")}
                  </Label>
                  {models.length > 0 && (
                    <OptionSelect
                      id={`${id}-file`}
                      value={file?.id ?? null}
                      options={models.map((one) => ({
                        value: one.id,
                        label: one.fileName,
                      }))}
                      onChange={(next) => {
                        setFileId(next);
                        setView(EMPTY_VIEW);
                        setParts([]);
                      }}
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    {fromItem && (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={copy.isPending}
                        onClick={() =>
                          copy.mutate(fromItem.id, {
                            onSuccess: (saved) => setFileId(saved.id),
                            onError: (caught) =>
                              toast.error(
                                errorText(
                                  caught,
                                  t("production:instructions.actions.failed"),
                                ),
                              ),
                          })
                        }
                      >
                        {t("production:instructions.model.useItem")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      loading={upload.isPending}
                      onClick={() => uploadInput.current?.click()}
                    >
                      <Upload aria-hidden />
                      {t("production:instructions.model.upload")}
                    </Button>
                    <input
                      ref={uploadInput}
                      type="file"
                      hidden
                      onChange={(event) => {
                        void addFiles([...(event.target.files ?? [])]);
                        event.target.value = "";
                      }}
                    />
                  </div>
                </div>
              </div>
              <Tabs defaultValue="step" className="min-h-0 flex-1 gap-0">
                <TabsList className="mx-4 mt-3">
                  <TabsTab value="step">
                    {t("production:instructions.model.stepTab")}
                  </TabsTab>
                  <TabsTab value="parts">
                    {t("production:instructions.model.partsTab")}
                    {report.parts.length > 0 && (
                      <Badge variant="outline" size="sm">
                        {report.parts.length}
                      </Badge>
                    )}
                  </TabsTab>
                  <TabsTab value="order">
                    {t("production:instructions.model.order.tab")}
                  </TabsTab>
                </TabsList>
                <TabsPanel value="step" className="space-y-4 p-4">
                  <ViewControls
                    view={view}
                    onCamera={() => {
                      const camera = viewer.current?.getCamera();
                      if (camera) setView((v) => ({ ...v, camera }));
                    }}
                    onClearCamera={() =>
                      setView((v) => ({ ...v, camera: null }))
                    }
                    onMove={(move) => setView((v) => ({ ...v, move }))}
                    onSuggest={() => void suggest()}
                    suggesting={interference.isPending}
                    onPlay={play}
                    hint={hint}
                  />
                  <PartList
                    parts={parts}
                    checked={checked}
                    onChecked={setChecked}
                    stateOf={stateOf}
                    onState={(state) => setState(checked, state)}
                    onFromOrder={fromOrder}
                    ready={Boolean(source) && !failed}
                  />
                </TabsPanel>
                <TabsPanel value="parts" className="space-y-4 p-4">
                  <CoverageLists
                    report={report}
                    lines={lines}
                    hasItem={Boolean(itemId)}
                  />
                </TabsPanel>
                <TabsPanel value="order" className="space-y-4 p-4">
                  <InstructionOrderPanel
                    steps={orderSteps}
                    parts={parts}
                    ready={Boolean(source) && !failed}
                    pending={mutate.reorder.isPending}
                    onUse={(stepIds) => mutate.reorder.mutateAsync(stepIds)}
                  />
                </TabsPanel>
              </Tabs>
            </div>
          </div>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
}

function ViewControls({
  view,
  onCamera,
  onClearCamera,
  onMove,
  onSuggest,
  suggesting,
  onPlay,
  hint,
}: {
  view: StepView;
  onCamera: () => void;
  onClearCamera: () => void;
  onMove: (move: StepView["move"]) => void;
  onSuggest: () => void;
  suggesting: boolean;
  onPlay: () => void;
  hint: string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const axis = view.move ? axisOf(view.move.direction) : null;
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="font-medium text-sm">
          {t("production:instructions.model.camera")}
        </p>
        <p className="text-muted-foreground text-sm">
          {view.camera
            ? t("production:instructions.model.cameraSaved")
            : t("production:instructions.model.cameraFree")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onCamera}>
            <Camera aria-hidden />
            {t("production:instructions.model.keepView")}
          </Button>
          {view.camera && (
            <Button size="sm" variant="ghost" onClick={onClearCamera}>
              {t("production:instructions.model.clearView")}
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="font-medium text-sm">
          {t("production:instructions.model.move")}
        </p>
        <p className="text-muted-foreground text-sm">
          {t("production:instructions.model.moveHelp")}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor={`${id}-axis`}>
              {t("production:instructions.model.direction")}
            </Label>
            <OptionSelect
              id={`${id}-axis`}
              value={view.move ? (axis ?? "custom") : null}
              noneLabel={t("production:instructions.model.noMove")}
              options={[
                ...AXES.map((one) => ({
                  value: one.value,
                  label: t("production:instructions.model.fromAxis", {
                    axis: one.value.toUpperCase(),
                  }),
                })),
                ...(view.move && !axis
                  ? [
                      {
                        value: "custom",
                        label: t("production:instructions.model.custom"),
                      },
                    ]
                  : []),
              ]}
              onChange={(next) => {
                const found = AXES.find((one) => one.value === next);
                if (!next) onMove(null);
                else if (found) {
                  onMove({
                    partIds: view.shown,
                    direction: found.direction,
                    distanceMm: view.move?.distanceMm ?? 50,
                  });
                }
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-distance`}>
              {t("production:instructions.model.distance")}
            </Label>
            <Input
              id={`${id}-distance`}
              type="number"
              min={1}
              max={100000}
              disabled={!view.move}
              value={view.move?.distanceMm ?? ""}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (view.move && value > 0) {
                  onMove({ ...view.move, distanceMm: value });
                }
              }}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            loading={suggesting}
            onClick={onSuggest}
          >
            <Sparkles aria-hidden />
            {t("production:instructions.model.suggest")}
          </Button>
          {view.move && (
            <Button size="sm" variant="outline" onClick={onPlay}>
              <Play aria-hidden />
              {t("production:instructions.model.play")}
            </Button>
          )}
        </div>
        {hint && (
          <p role="status" className="text-muted-foreground text-sm">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

function PartList({
  parts,
  checked,
  onChecked,
  stateOf,
  onState,
  onFromOrder,
  ready,
}: {
  parts: readonly PosedPart[];
  checked: ReadonlySet<string>;
  onChecked: (next: Set<string>) => void;
  stateOf: (partId: string) => PartState;
  onState: (state: PartState) => void;
  onFromOrder: () => void;
  ready: boolean;
}) {
  const { t } = useTranslation();
  const states: Record<PartState, string> = {
    step: t("production:instructions.model.stateStep"),
    ghosted: t("production:instructions.model.stateGhosted"),
    hidden: t("production:instructions.model.stateHidden"),
    normal: t("production:instructions.model.stateNormal"),
  };
  if (!ready || parts.length === 0) {
    return (
      <SectionEmpty>
        {t("production:instructions.model.partsEmpty")}
      </SectionEmpty>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-sm">
          {t("production:instructions.model.parts")}
        </p>
        <Button size="sm" variant="ghost" onClick={onFromOrder}>
          {t("production:instructions.model.fromOrder")}
        </Button>
      </div>
      <p className="text-muted-foreground text-sm">
        {t("production:instructions.model.partsHelp")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {(["step", "ghosted", "hidden", "normal"] as const).map((state) => (
          <Button
            key={state}
            size="sm"
            variant="outline"
            disabled={checked.size === 0}
            onClick={() => onState(state)}
          >
            {states[state]}
          </Button>
        ))}
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {parts.map((part) => {
          const state = stateOf(part.id);
          return (
            <li key={part.id}>
              <div
                className="flex min-h-10 items-center gap-2 px-2 py-1.5 text-sm"
                style={{ paddingInlineStart: `${0.5 + part.depth * 0.75}rem` }}
              >
                <Checkbox
                  aria-label={partName(part.name) || part.id}
                  checked={checked.has(part.id)}
                  onCheckedChange={(on) => {
                    const next = new Set(checked);
                    if (on) next.add(part.id);
                    else next.delete(part.id);
                    onChecked(next);
                  }}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    part.group && "font-medium",
                  )}
                >
                  {partName(part.name) || part.id}
                </span>
                {state !== "normal" && (
                  <Badge
                    variant={state === "step" ? "default" : "outline"}
                    size="sm"
                  >
                    {states[state]}
                  </Badge>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CoverageLists({
  report,
  lines,
  hasItem,
}: {
  report: CoverageReport<BomLineRef>;
  lines: readonly BomLineRef[];
  hasItem: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="font-medium text-sm">
          {t("production:instructions.model.unusedParts")}
        </h3>
        {report.parts.length === 0 ? (
          <SectionEmpty>
            {t("production:instructions.model.allPartsUsed")}
          </SectionEmpty>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {report.parts.map((part) => (
              <li key={part.id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">{part.name}</span>
                {part.line && (
                  <span className="shrink-0 text-muted-foreground">
                    {part.line.number}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-medium text-sm">
          {t("production:instructions.model.bomLines")}
        </h3>
        {!hasItem ? (
          <SectionEmpty>
            {t("production:instructions.model.noItem")}
          </SectionEmpty>
        ) : lines.length === 0 ? (
          <SectionEmpty>
            {t("production:instructions.model.noBom")}
          </SectionEmpty>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {lines.map((line) => {
              const numbers = report.lineSteps.get(line.lineId) ?? [];
              return (
                <li
                  key={line.lineId}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {line.number} · {line.name}
                  </span>
                  {numbers.length > 0 ? (
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {t("production:instructions.model.inSteps", {
                        steps: numbers.join(", "),
                      })}
                    </span>
                  ) : (
                    <Badge variant="outline" size="sm">
                      {t("production:instructions.model.inNoStep")}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
