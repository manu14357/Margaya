import { Link, useNavigate } from "@tanstack/react-router";
import {
  ClipboardList,
  FileDown,
  FilePlus2,
  ListOrdered,
  MoreHorizontal,
  Pencil,
  Table2,
  Trash2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { type Drawing, exportDrawingCsv } from "@/fetchers/quality/drawing";
import {
  useDeleteDrawing,
  useDrawing,
  useUpdateDrawing,
} from "@/hooks/queries/quality/use-drawings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import {
  planStatusVariant,
  useInspectionLabels,
} from "../quality/inspection/inspection-labels";
import { errorText, shortDate } from "../quality/quality-states";
import {
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "../quality/quality-ui";
import {
  EditableTitle,
  QualityBack,
  QualityRecordFrame,
  QualityRecordHeader,
} from "../quality/record-frame";
import { AddToPlanDialog } from "./add-to-plan-dialog";
import { DrawingDetailsDialog, ReviseDrawingDialog } from "./drawing-dialogs";
import { DrawingWorkbench } from "./drawing-workbench";
import { useBalloonEditor } from "./use-balloon-editor";

const DRAWING_RECORD = "drawing";

export default function DrawingPage({
  workspaceId,
  drawingId,
}: {
  workspaceId: string;
  drawingId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <DrawingContent workspaceId={workspaceId} drawingId={drawingId} />
    </AppGate>
  );
}

function DrawingContent({
  workspaceId,
  drawingId,
}: {
  workspaceId: string;
  drawingId: string;
}) {
  const { t } = useTranslation();
  const drawing = useDrawing(workspaceId, drawingId);
  const back = (
    <QualityBack
      workspaceId={workspaceId}
      tab="inspections"
      label={t("quality:plans.back")}
    />
  );
  return (
    <QualityRecordFrame query={drawing} back={back}>
      {(record) => (
        <DrawingView
          key={record.id}
          workspaceId={workspaceId}
          drawing={record}
          back={back}
        />
      )}
    </QualityRecordFrame>
  );
}

function DrawingView({
  workspaceId,
  drawing,
  back,
}: {
  workspaceId: string;
  drawing: Drawing;
  back: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateInspectionPlans, isCheckingPermissions } =
    useWorkspacePermission();
  const mayEdit = !isCheckingPermissions && canUpdateInspectionPlans();
  const editing = mayEdit && drawing.newest;
  const [dialog, setDialog] = useState<
    "plan" | "revise" | "details" | "delete" | null
  >(null);
  const [exporting, setExporting] = useState(false);
  const editor = useBalloonEditor(workspaceId, drawing);
  const update = useUpdateDrawing(workspaceId, drawing.id);
  const remove = useDeleteDrawing(workspaceId);
  const describe = useDrawingHistoryTexts();
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: DRAWING_RECORD,
    recordId: drawing.id,
    document: "balloons",
  });
  const waiting = editor.shown.some((row) => row.state === "proposed");
  const newest = [...drawing.revisions].sort(
    (a, b) => b.revision - a.revision,
  )[0];
  const failed = (error: unknown) =>
    toast.error(errorText(error, t("quality:toast.saveError")));
  const close = () => setDialog(null);

  const saveCsv = async () => {
    setExporting(true);
    try {
      const { blob, fileName } = await exportDrawingCsv(drawing.id);
      saveFile(blob, fileName);
    } catch (error) {
      failed(error);
    } finally {
      setExporting(false);
    }
  };

  const headerActions = (
    <>
      {editing && (
        <Button
          size="xs"
          className="gap-1"
          disabled={editor.shown.length === 0}
          aria-label={t("quality:drawings.plan.title")}
          data-tip="page.primary"
          onClick={() => {
            if (waiting) toast.info(t("quality:drawings.plan.openFirst"));
            else setDialog("plan");
          }}
        >
          <ClipboardList aria-hidden className="size-3" />
          <TopBarLabel className="hidden sm:inline">
            {t("quality:drawings.plan.title")}
          </TopBarLabel>
        </Button>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={t("common:actions.moreActions")}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem
            disabled={pdf.busy || !drawing.file}
            onClick={() => void pdf.download()}
          >
            <FileDown aria-hidden />
            {pdf.label}
          </MenuItem>
          <MenuItem disabled={exporting} onClick={() => void saveCsv()}>
            <Table2 aria-hidden />
            {t("quality:drawings.actions.csv")}
          </MenuItem>
          {editing && (
            <>
              <MenuSeparator />
              {drawing.revision === 1 && (
                <MenuItem
                  disabled={editor.busy || editor.shown.length === 0}
                  onClick={editor.renumber}
                >
                  <ListOrdered aria-hidden />
                  {t("quality:drawings.actions.renumber")}
                </MenuItem>
              )}
              <MenuItem
                disabled={!drawing.file}
                onClick={() => setDialog("revise")}
              >
                <FilePlus2 aria-hidden />
                {t("quality:drawings.revise.title")}
              </MenuItem>
              <MenuItem onClick={() => setDialog("details")}>
                <Pencil aria-hidden />
                {t("quality:drawings.details.title")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={() => setDialog("delete")}
              >
                <Trash2 aria-hidden />
                {t("common:actions.delete")}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </>
  );

  return (
    <>
      <PageTitle title={`${drawing.number} · ${drawing.title}`} />
      <WorkspaceLayout
        title={drawing.number}
        back={back}
        headerActions={headerActions}
      >
        <div className="mx-auto flex w-full max-w-[100rem] flex-col gap-5 px-4 py-4 md:px-6">
          <QualityRecordHeader
            number={drawing.number}
            title={
              <EditableTitle
                value={drawing.title}
                canEdit={editing}
                label={t("quality:drawings.fields.title")}
                onSave={(title) =>
                  update.mutate({ title }, { onError: failed })
                }
              />
            }
            sub={
              <MetaLine
                parts={[
                  t("quality:drawings.revisionOf", {
                    revision: drawing.revisionLabel || drawing.revision,
                  }),
                  drawing.item && (
                    <Link
                      key="item"
                      to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                      params={{ workspaceId, itemId: drawing.item.id }}
                      className="hover:underline"
                    >
                      {`${drawing.item.number} · ${drawing.item.name}`}
                    </Link>
                  ),
                  drawing.unit,
                  shortDate(drawing.updatedAt, i18n.language),
                ]}
              />
            }
          />
          {!drawing.newest && newest && (
            <p className="flex flex-wrap items-center gap-x-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
              {t("quality:drawings.older")}
              <Link
                to="/dashboard/workspace/$workspaceId/quality/drawings/$drawingId"
                params={{ workspaceId, drawingId: newest.id }}
                className="font-medium text-primary underline-offset-2 hover:underline"
              >
                {t("quality:drawings.openNewest")}
              </Link>
            </p>
          )}
          <DrawingWorkbench
            workspaceId={workspaceId}
            drawing={drawing}
            editing={editing}
            editor={editor}
          />
          <PlansSection workspaceId={workspaceId} drawing={drawing} />
          {drawing.revisions.length > 1 && (
            <RevisionsSection workspaceId={workspaceId} drawing={drawing} />
          )}
          <RecordHistory
            workspaceId={workspaceId}
            recordType={DRAWING_RECORD}
            recordId={drawing.id}
            describeAction={describe}
          />
        </div>
      </WorkspaceLayout>
      {dialog === "plan" && (
        <AddToPlanDialog
          workspaceId={workspaceId}
          drawing={drawing}
          onClose={close}
        />
      )}
      {dialog === "revise" && (
        <ReviseDrawingDialog
          workspaceId={workspaceId}
          drawing={drawing}
          onClose={close}
          onCreated={(drawingId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/quality/drawings/$drawingId",
              params: { workspaceId, drawingId },
            })
          }
        />
      )}
      {dialog === "details" && (
        <DrawingDetailsDialog
          workspaceId={workspaceId}
          drawing={drawing}
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={drawing.number}
        description={
          drawing.revision > 1
            ? t("quality:drawings.deleteRevision")
            : t("quality:drawings.deleteDescription")
        }
        open={dialog === "delete"}
        onOpenChange={(next) => !next && close()}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(drawing.id, {
            onSuccess: () => {
              close();
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: "inspections" },
              });
            },
            onError: failed,
          })
        }
      />
    </>
  );
}

function PlansSection({
  workspaceId,
  drawing,
}: {
  workspaceId: string;
  drawing: Drawing;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useInspectionLabels();
  return (
    <QualitySection id={id} title={t("quality:inspection.plans")}>
      {drawing.plans.length === 0 ? (
        <SectionEmpty>{t("quality:drawings.noPlans")}</SectionEmpty>
      ) : (
        <SectionList>
          {drawing.plans.map((plan) => (
            <li key={plan.id}>
              <Link
                to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
                params={{ workspaceId, planId: plan.id }}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:min-h-11"
              >
                <span className="font-mono text-muted-foreground text-xs">
                  {plan.number}
                </span>
                <span className="min-w-0 flex-1 basis-40 break-words">
                  {plan.name}
                </span>
                <Badge variant={planStatusVariant(plan.status)}>
                  {labels.planStatus[plan.status]}
                </Badge>
                <MetaLine
                  parts={[
                    t("quality:plans.revisionShort", {
                      revision: plan.revision,
                    }),
                    t("quality:plans.characteristicCount", {
                      count: plan.characteristicCount,
                    }),
                  ]}
                />
              </Link>
            </li>
          ))}
        </SectionList>
      )}
    </QualitySection>
  );
}

function RevisionsSection({
  workspaceId,
  drawing,
}: {
  workspaceId: string;
  drawing: Drawing;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  return (
    <QualitySection id={id} title={t("quality:drawings.revisions")}>
      <SectionList>
        {drawing.revisions.map((row) => {
          const here = row.id === drawing.id;
          return (
            <li key={row.id}>
              <Link
                to="/dashboard/workspace/$workspaceId/quality/drawings/$drawingId"
                params={{ workspaceId, drawingId: row.id }}
                aria-current={here ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 px-3 py-2 text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:min-h-11",
                  here && "font-medium",
                )}
              >
                <span className="min-w-0 flex-1">
                  {t("quality:drawings.revisionOf", {
                    revision: row.revisionLabel || row.revision,
                  })}
                </span>
                <span className="font-normal text-muted-foreground text-xs">
                  {shortDate(row.createdAt, i18n.language)}
                </span>
              </Link>
            </li>
          );
        })}
      </SectionList>
    </QualitySection>
  );
}

/** The drawing's own actions as sentences for its history. */
function useDrawingHistoryTexts() {
  const { t } = useTranslation();
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  const list = (value: unknown) =>
    Array.isArray(value) ? value.join(", ") : "";
  return (action: string, changes: Record<string, unknown>) => {
    switch (action) {
      case "revised":
        return t("quality:drawings.history.revised");
      case "file_set":
        return t("quality:drawings.history.fileSet");
      case "balloons_found":
        return t("quality:drawings.history.found", {
          count: count(changes.added) + count(changes.changed),
        });
      case "balloons_checked":
        return t("quality:drawings.history.checked");
      case "balloons_merged":
        return t("quality:drawings.history.merged", {
          from: list(changes.from),
          into: count(changes.into),
        });
      case "balloons_removed":
        return t("quality:drawings.history.removed", {
          numbers: list(changes.numbers),
        });
      case "balloons_renumbered":
        return t("quality:drawings.history.renumbered");
      case "added_to_plan":
        return t("quality:drawings.history.addedToPlan", {
          plan: String(changes.plan ?? ""),
        });
      case "plan_undone":
        return t("quality:drawings.history.planUndone", {
          plan: String(changes.plan ?? ""),
        });
      default:
        return null;
    }
  };
}
