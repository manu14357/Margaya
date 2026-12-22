import { Link, useNavigate } from "@tanstack/react-router";
import { Ruler } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { ModelDimension } from "@/fetchers/geometry/geometry";
import type { ItemDetail } from "@/fetchers/item/item";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { useDrawModel } from "@/hooks/mutations/geometry/use-draw-model";
import {
  type ModelRef,
  useModelDimensions,
} from "@/hooks/queries/geometry/use-geometry";
import { useDrawings } from "@/hooks/queries/quality/use-drawings";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** Rows shown before "Show all": enough to see what kind of file it is. */
const FIRST = 8;

/**
 * The dimensions and tolerances the design program stored in the model. They
 * go to an inspection plan the way a drawing's do: as balloons to check.
 */
export function ModelDimensionsSection({
  workspaceId,
  item,
  file,
  model,
}: {
  workspaceId: string;
  item: ItemDetail;
  file: RecordFile;
  model: ModelRef;
}) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const { data, isPending, isError, refetch } = useModelDimensions(model);
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadInspectionPlans, canUpdateInspectionPlans } =
    useWorkspacePermission();
  const quality = isEnabled("quality") && canReadInspectionPlans();
  const drawings = useDrawings(workspaceId, { itemId: item.id }, quality);
  const draw = useDrawModel(workspaceId);
  const kinds: Record<ModelDimension["kind"], string> = {
    dimension: t("items:model3d.dimensions.kinds.dimension"),
    tolerance: t("items:model3d.dimensions.kinds.tolerance"),
    datum: t("items:model3d.dimensions.kinds.datum"),
    note: t("items:model3d.dimensions.kinds.note"),
  };
  const known = drawings.data?.drawings ?? [];

  const start = () =>
    draw.mutate(
      {
        title: item.name.slice(0, 200),
        itemId: item.id,
        revisionLabel: file.revisionLabel || item.revision || null,
        source: {
          recordType: file.recordType,
          recordId: file.recordId,
          fileId: file.id,
        },
      },
      {
        onSuccess: (drawing) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/quality/drawings/$drawingId",
            params: { workspaceId, drawingId: drawing.id },
          }),
        onError: (error) =>
          toast.error(
            errorText(error, t("items:model3d.dimensions.drawFailed")),
          ),
      },
    );

  return (
    <RecordSection
      id={id}
      title={t("items:model3d.dimensions.title")}
      actions={
        quality &&
        canUpdateInspectionPlans() && (
          <Button
            size="sm"
            variant="outline"
            loading={draw.isPending}
            onClick={start}
          >
            <Ruler aria-hidden />
            {t("items:model3d.dimensions.draw")}
          </Button>
        )
      }
    >
      <p className="text-muted-foreground text-sm">
        {quality
          ? t("items:model3d.dimensions.descriptionInspect")
          : t("items:model3d.dimensions.description")}
      </p>
      {isError ? (
        <LoadError onRetry={() => void refetch()} />
      ) : isPending ? (
        <RowsSkeleton rows={4} />
      ) : (
        <SectionList>
          {(all ? data : data.slice(0, FIRST)).map((row) => (
            <li
              key={row.id}
              className="flex min-w-0 items-baseline gap-3 px-3 py-1.5 text-sm"
            >
              <span className="w-24 shrink-0 text-muted-foreground text-xs">
                {kinds[row.kind]}
              </span>
              <span className="min-w-0 break-words tabular-nums">
                {row.text}
              </span>
            </li>
          ))}
        </SectionList>
      )}
      {data && data.length > FIRST && (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
        >
          {all
            ? t("items:model3d.dimensions.fewer")
            : t("items:model3d.dimensions.all", { count: data.length })}
        </Button>
      )}
      {known.length > 0 && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          <span className="text-muted-foreground">
            {t("items:model3d.dimensions.drawings")}
          </span>
          {known.map((drawing) => (
            <Link
              key={drawing.id}
              to="/dashboard/workspace/$workspaceId/quality/drawings/$drawingId"
              params={{ workspaceId, drawingId: drawing.id }}
              className="text-primary underline-offset-4 hover:underline"
            >
              {drawing.number}
            </Link>
          ))}
        </p>
      )}
    </RecordSection>
  );
}
