import { Link } from "@tanstack/react-router";
import { CircleSlash2, Undo2 } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { MemberPicker } from "@/components/people/person-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { usePickingActions } from "@/hooks/queries/inventory/use-picking";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

// What a stock document shows when it is a picking list: who picks it, how
// far it is, and per line whether it was found short or not at all.

const isOpen = (document: StockDocument) =>
  document.status === "draft" || document.status === "in_transit";

export function PickingSummary({
  workspaceId,
  document,
}: {
  workspaceId: string;
  document: StockDocument;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canMoveStock, canReadWorkOrders } = useWorkspacePermission();
  const { assign } = usePickingActions(workspaceId, document.id);
  const { picking } = document;
  if (!picking) return null;
  const total =
    picking.toPick + picking.picked + picking.short + picking.noStock;
  const mayAssign = canMoveStock() && isOpen(document);
  return (
    <section
      aria-label={t("inventory:picking.summary")}
      className="mb-4 flex flex-col gap-3 rounded-md border border-border bg-card px-3 py-3 sm:flex-row sm:flex-wrap sm:items-end"
    >
      <div className="flex min-w-0 flex-col gap-1 sm:w-64">
        <label htmlFor={`${id}-picker`} className="font-medium text-sm">
          {t("inventory:picking.form.assignee")}
        </label>
        {mayAssign ? (
          <MemberPicker
            id={`${id}-picker`}
            workspaceId={workspaceId}
            value={picking.assignee?.id ?? null}
            noneLabel={t("inventory:picking.unassigned")}
            disabled={assign.isPending}
            onChange={(assigneeId) =>
              assign.mutate(assigneeId, {
                onSuccess: () => toast.success(t("inventory:picking.assigned")),
                onError: (caught) =>
                  toast.error(
                    errorText(caught, t("inventory:picking.assignFailed")),
                  ),
              })
            }
          />
        ) : (
          <span id={`${id}-picker`} className="text-sm">
            {picking.assignee?.name ?? t("inventory:picking.unassigned")}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-sm tabular-nums">
          {t("inventory:picking.progress", {
            done: total - picking.toPick,
            count: total,
          })}
        </span>
        <span className="flex flex-wrap gap-1.5">
          {picking.picked > 0 && (
            <Badge variant="success">
              {t("inventory:picking.pickedCount", { count: picking.picked })}
            </Badge>
          )}
          {picking.short > 0 && (
            <Badge variant="warning">
              {t("inventory:picking.shortCount", { count: picking.short })}
            </Badge>
          )}
          {picking.noStock > 0 && (
            <Badge variant="error">
              {t("inventory:picking.noStockCount", { count: picking.noStock })}
            </Badge>
          )}
          {picking.toPick > 0 && (
            <Badge variant="secondary">
              {t("inventory:picking.toPickCount", { count: picking.toPick })}
            </Badge>
          )}
        </span>
      </div>
      {picking.workOrder && (
        <div className="text-sm">
          {canReadWorkOrders() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
              params={{ workspaceId, orderId: picking.workOrder.id }}
              className="font-medium underline-offset-2 hover:underline"
            >
              {t("inventory:picking.forOrder", {
                number: picking.workOrder.number,
              })}
            </Link>
          ) : (
            t("inventory:picking.forOrder", {
              number: picking.workOrder.number,
            })
          )}
        </div>
      )}
      {isOpen(document) && picking.toPick === 0 && picking.picked > 0 && (
        <p className="basis-full text-muted-foreground text-xs">
          {t("inventory:picking.finishHint")}
        </p>
      )}
    </section>
  );
}

/** A line's mark, and the buttons to mark it not found or take that back. */
export function PickLineMarks({
  workspaceId,
  document,
  line,
}: {
  workspaceId: string;
  document: StockDocument;
  line: StockDocumentLine;
}) {
  const { t } = useTranslation();
  const { canMoveStock } = useWorkspacePermission();
  const actions = usePickingActions(workspaceId, document.id);
  if (!document.picking || line.pickState === null) return null;
  const may = canMoveStock() && isOpen(document) && !line.moved;
  const send = (result: "no_stock" | "to_pick") =>
    actions.line.mutate(
      { lineId: line.id, result },
      {
        onError: (caught) =>
          toast.error(errorText(caught, t("inventory:picking.lineFailed"))),
      },
    );
  const marked = line.pickState === "short" || line.pickState === "no_stock";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {line.pickState === "short" && (
        <Badge variant="warning">{t("inventory:picking.state.short")}</Badge>
      )}
      {line.pickState === "no_stock" && (
        <Badge variant="error">{t("inventory:picking.state.no_stock")}</Badge>
      )}
      {may && !marked && (
        <Button
          size="xs"
          variant="outline"
          loading={actions.line.isPending}
          onClick={() => send("no_stock")}
        >
          <CircleSlash2 aria-hidden />
          {t("inventory:picking.notFound")}
        </Button>
      )}
      {may && marked && (
        <Button
          size="xs"
          variant="ghost"
          loading={actions.line.isPending}
          onClick={() => send("to_pick")}
        >
          <Undo2 aria-hidden />
          {t("inventory:picking.clearMark")}
        </Button>
      )}
    </div>
  );
}
