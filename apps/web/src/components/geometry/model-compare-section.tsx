import {
  type ComparedPart,
  compareParts,
  type ModelPose,
  ModelPoseViewer,
  type PartChange,
  type PosedPart,
  type ShownPart,
} from "@margaya/file-preview";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import { useRevisionLabel } from "@/components/items/item-ui";
import {
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemDetail } from "@/fetchers/item/item";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useGeometryModel } from "@/hooks/queries/geometry/use-geometry";
import { useRecordFiles } from "@/hooks/queries/record-file/use-record-services";
import { cn } from "@/lib/cn";
import { resolveFileUrl } from "@/lib/file-preview";
import { formatNumber } from "@/lib/format";
import {
  modelFilesOf,
  modelViewerSource,
  recordPreviewFile,
  shownModelFile,
} from "@/lib/record-files/preview";
import { modelRefOf } from "./model-parts-ref";

// Two versions of a model beside each other: what was added, taken out,
// reshaped or moved, in colour, with everything else see-through. Compared by
// the parts the geometry service read when both have them, else by the parts
// of the two models on screen.

const COLORS: Record<PartChange["kind"], string> = {
  added: "#2f9e5a",
  removed: "#d64545",
  changed: "#e8912d",
  moved: "#2f7fd6",
};

const partsOf = (
  parts: NonNullable<ReturnType<typeof useGeometryModel>["data"]>["parts"],
): ComparedPart[] => parts.filter((part) => !part.assembly);

/** The changed parts in colour, the picked one alone when there is one. */
function poseOf(
  parts: readonly PosedPart[],
  changes: readonly PartChange[],
  side: "before" | "after",
  picked: PartChange | null,
): ModelPose {
  const colors: Record<string, string> = {};
  for (const change of picked ? [picked] : changes) {
    const id = change[side];
    if (id) colors[id] = COLORS[change.kind];
  }
  return {
    colors,
    ghosted: parts
      .filter((part) => !part.group && !colors[part.id])
      .map((part) => part.id),
  };
}

function Side({
  title,
  file,
  parts,
  pose,
  onReady,
  onParts,
  onFailed,
}: {
  title: string;
  file: RecordFile;
  parts: readonly PosedPart[];
  pose: ModelPose;
  onReady: (parts: PosedPart[]) => void;
  onParts: (parts: ShownPart[]) => void;
  onFailed: () => void;
}) {
  const { t } = useTranslation();
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  const preview = recordPreviewFile(file);
  const poster = file.model?.posterUrl
    ? resolveFileUrl(file.model.posterUrl)
    : null;
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <figcaption className="truncate text-muted-foreground text-xs">
        {title}
      </figcaption>
      <div className="h-72 overflow-hidden rounded-md border border-border bg-card">
        {preview && (
          <ModelPoseViewer
            className="margaya-file-preview"
            source={modelViewerSource(preview)}
            poster={poster}
            pose={parts.length > 0 ? pose : NOTHING}
            label={title}
            labels={labels}
            theme={theme}
            onReady={onReady}
            onParts={onParts}
            onFailed={onFailed}
          />
        )}
      </div>
    </figure>
  );
}
const NOTHING: ModelPose = {};

/** `file` against `other`, which is the older one. */
function Comparison({
  file,
  other,
  fileTitle,
  otherTitle,
}: {
  file: RecordFile;
  other: RecordFile;
  fileTitle: string;
  otherTitle: string;
}) {
  const { t, i18n } = useTranslation();
  const newRef = modelRefOf(file);
  const oldRef = modelRefOf(other);
  const read = newRef !== null && oldRef !== null;
  const newModel = useGeometryModel(read ? newRef : null);
  const oldModel = useGeometryModel(read ? oldRef : null);
  const [posedNew, setPosedNew] = useState<PosedPart[]>([]);
  const [posedOld, setPosedOld] = useState<PosedPart[]>([]);
  const [shownNew, setShownNew] = useState<ShownPart[] | null>(null);
  const [shownOld, setShownOld] = useState<ShownPart[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<PartChange | null>(null);

  const before = read
    ? oldModel.data && partsOf(oldModel.data.parts)
    : shownOld;
  const after = read ? newModel.data && partsOf(newModel.data.parts) : shownNew;
  const result = useMemo(
    () => (before && after ? compareParts(before, after) : null),
    [before, after],
  );
  const changes = result?.changes ?? NO_CHANGES;
  const newPose = useMemo(
    () => poseOf(posedNew, changes, "after", picked),
    [posedNew, changes, picked],
  );
  const oldPose = useMemo(
    () => poseOf(posedOld, changes, "before", picked),
    [posedOld, changes, picked],
  );
  const kinds: Record<PartChange["kind"], string> = {
    added: t("items:model3d.compare.added"),
    removed: t("items:model3d.compare.removed"),
    changed: t("items:model3d.compare.changed"),
    moved: t("items:model3d.compare.moved"),
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <Side
          title={otherTitle}
          file={other}
          parts={posedOld}
          pose={oldPose}
          onReady={setPosedOld}
          onParts={setShownOld}
          onFailed={() => setFailed(true)}
        />
        <Side
          title={fileTitle}
          file={file}
          parts={posedNew}
          pose={newPose}
          onReady={setPosedNew}
          onParts={setShownNew}
          onFailed={() => setFailed(true)}
        />
      </div>
      {newModel.isError || oldModel.isError ? (
        <LoadError
          onRetry={() => {
            void newModel.refetch();
            void oldModel.refetch();
          }}
        />
      ) : !result && failed && !read ? (
        <SectionEmpty>{t("items:model3d.compare.failed")}</SectionEmpty>
      ) : !result ? (
        <Skeleton className="h-10 w-full" />
      ) : changes.length === 0 ? (
        <SectionEmpty>{t("items:model3d.compare.same")}</SectionEmpty>
      ) : (
        <>
          <p className="text-muted-foreground text-sm" aria-live="polite">
            {t("items:model3d.compare.summary", {
              changed: formatNumber(changes.length, undefined, i18n.language),
              same: formatNumber(result.same, undefined, i18n.language),
            })}
          </p>
          <div className="max-h-96 overflow-y-auto rounded-md">
            <SectionList>
              {changes.map((change) => (
                <li key={`${change.before}|${change.after}`}>
                  <button
                    type="button"
                    aria-pressed={picked === change}
                    className={cn(
                      "flex min-h-9 w-full min-w-0 items-center gap-2.5 px-3 py-1.5 text-start text-sm hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none pointer-coarse:min-h-11",
                      picked === change && "bg-accent",
                    )}
                    onClick={() =>
                      setPicked((now) => (now === change ? null : change))
                    }
                  >
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: COLORS[change.kind] }}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {change.name || t("items:model3d.compare.unnamed")}
                    </span>
                    <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                      {change.kind === "moved" && change.distance !== null
                        ? t("items:model3d.compare.movedBy", {
                            distance: formatNumber(
                              change.distance,
                              { maximumFractionDigits: 2 },
                              i18n.language,
                            ),
                          })
                        : kinds[change.kind]}
                    </span>
                  </button>
                </li>
              ))}
            </SectionList>
          </div>
        </>
      )}
    </div>
  );
}
const NO_CHANGES: PartChange[] = [];

/** Shown when the item has another revision, or a second model, to compare. */
export function ModelCompareSection({
  workspaceId,
  item,
  file,
  models,
}: {
  workspaceId: string;
  item: ItemDetail;
  file: RecordFile;
  models: readonly RecordFile[];
}) {
  const { t } = useTranslation();
  const id = useId();
  const [choice, setChoice] = useState<string | null>(null);
  const [kind, value = ""] = choice?.split(":") ?? [];
  const otherRevision = useRecordFiles(
    { workspaceId, recordType: "item", recordId: value },
    kind === "revision",
  );
  const revisionName = useRevisionLabel();
  const revisions = item.revisions.filter((entry) => entry.id !== item.id);
  const otherFiles = models.filter((entry) => entry.id !== file.id);
  if (revisions.length + otherFiles.length === 0) return null;
  const options = [
    ...revisions.map((entry) => ({
      value: `revision:${entry.id}`,
      label: revisionName(entry.revision),
    })),
    ...otherFiles.map((entry) => ({
      value: `file:${entry.id}`,
      label: entry.fileName,
    })),
  ];
  const other =
    kind === "file"
      ? otherFiles.find((entry) => entry.id === value)
      : kind === "revision"
        ? shownModelFile(modelFilesOf(otherRevision.data?.files))
        : undefined;
  const chosen = options.find((option) => option.value === choice);

  return (
    <RecordSection id={id} title={t("items:model3d.compare.title")}>
      <OptionSelect
        value={chosen?.value ?? null}
        label={t("items:model3d.compare.with")}
        noneLabel={t("items:model3d.compare.choose")}
        className="sm:max-w-72"
        options={options}
        onChange={setChoice}
      />
      {!chosen ? (
        <p className="text-muted-foreground text-sm">
          {t("items:model3d.compare.description")}
        </p>
      ) : other ? (
        <Comparison
          key={`${other.id}|${file.id}`}
          file={file}
          other={other}
          fileTitle={
            kind === "revision"
              ? `${revisionName(item.revision)} · ${file.fileName}`
              : file.fileName
          }
          otherTitle={
            kind === "revision"
              ? `${chosen.label} · ${other.fileName}`
              : other.fileName
          }
        />
      ) : otherRevision.isError ? (
        <LoadError onRetry={() => void otherRevision.refetch()} />
      ) : otherRevision.isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <SectionEmpty>{t("items:model3d.compare.noModel")}</SectionEmpty>
      )}
    </RecordSection>
  );
}
