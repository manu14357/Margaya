import { useNavigate } from "@tanstack/react-router";
import { FileImage, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import { PageActions } from "@/components/common/page-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDrawings } from "@/hooks/queries/quality/use-drawings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { ListRow, ListToolbar } from "../quality/quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality/quality-states";
import { MetaLine } from "../quality/quality-ui";
import { NewDrawingDialog } from "./drawing-dialogs";

/** The newest revision of every drawing with balloons, last changed first. */
export function DrawingsList({
  workspaceId,
  q,
  head,
}: {
  workspaceId: string;
  q: string;
  head: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateInspectionPlans, isCheckingPermissions } =
    useWorkspacePermission();
  const mayEdit = !isCheckingPermissions && canUpdateInspectionPlans();
  const [creating, setCreating] = useState(false);
  const drawings = useDrawings(workspaceId, q ? { q } : {});
  const rows = drawings.data?.drawings ?? [];
  const open = (drawingId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/drawings/$drawingId",
      params: { workspaceId, drawingId },
    });

  return (
    <>
      <ListToolbar>{head}</ListToolbar>
      {mayEdit && (
        <PageActions>
          <Button
            size="xs"
            className="gap-1"
            aria-label={t("quality:drawings.new.title")}
            data-tip="page.primary"
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">
              {t("quality:drawings.new.title")}
            </TopBarLabel>
          </Button>
        </PageActions>
      )}
      <div>
        {drawings.isPending ? (
          <QualityRowsSkeleton />
        ) : drawings.isError ? (
          drawings.error instanceof HttpError &&
          drawings.error.status === 403 ? (
            <QualityEmpty
              icon={<FileImage aria-hidden />}
              title={t("quality:noAccess.title")}
              description={t("quality:noAccess.description")}
            />
          ) : (
            <QualityLoadError onRetry={() => void drawings.refetch()} />
          )
        ) : rows.length === 0 ? (
          <QualityEmpty
            icon={<FileImage aria-hidden />}
            title={
              q
                ? t("quality:drawings.list.noMatch")
                : t("quality:drawings.list.emptyTitle")
            }
            description={
              q
                ? t("quality:drawings.list.noMatchDescription")
                : t("quality:drawings.list.emptyDescription")
            }
            action={
              !q && mayEdit ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("quality:drawings.new.title")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul aria-label={t("quality:drawings.title")}>
            {rows.map((drawing) => (
              <li key={drawing.id}>
                <ListRow
                  onClick={() => open(drawing.id)}
                  number={drawing.number}
                  title={drawing.title}
                  meta={
                    <>
                      {drawing.openCount > 0 && (
                        <Badge variant="warning">
                          {t("quality:drawings.toCheck", {
                            count: drawing.openCount,
                          })}
                        </Badge>
                      )}
                      <MetaLine
                        parts={[
                          t("quality:drawings.revisionOf", {
                            revision: drawing.revisionLabel || drawing.revision,
                          }),
                          drawing.item
                            ? `${drawing.item.number} · ${drawing.item.name}`
                            : null,
                          t("quality:drawings.balloonCount", {
                            count: drawing.balloonCount,
                          }),
                          shortDate(drawing.updatedAt, i18n.language),
                        ]}
                      />
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {mayEdit && (
        <NewDrawingDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={open}
        />
      )}
    </>
  );
}
