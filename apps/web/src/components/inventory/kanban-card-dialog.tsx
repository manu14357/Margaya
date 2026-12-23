import { Link } from "@tanstack/react-router";
import { Pencil, Power, QrCode, RefreshCw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  MoreActions,
  PropertyRow,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import type { KanbanCard } from "@/fetchers/inventory/stock";
import {
  useDeleteKanban,
  useRequestRefill,
  useSaveKanban,
} from "@/hooks/mutations/inventory/use-stock-mutations";
import { useKanbanCard } from "@/hooks/queries/inventory/use-stock";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { submissionKey } from "./count-errors";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { KanbanLabelsDialog } from "./stock-labels";

const LINK =
  "rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * One kanban card, opened from the list or by scanning it. Scanning only
 * opens it; the refill is asked for with the button.
 */
export function KanbanCardDialog({
  workspaceId,
  cardId,
  onClose,
  onEdit,
}: {
  workspaceId: string;
  cardId: string | null;
  onClose: () => void;
  onEdit: (card: KanbanCard) => void;
}) {
  const { t } = useTranslation();
  const card = useKanbanCard(workspaceId, cardId);
  const missing = card.error instanceof HttpError && card.error.status === 404;
  return (
    <Dialog
      open={cardId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {card.data ? (
          <CardBody
            workspaceId={workspaceId}
            card={card.data}
            onClose={onClose}
            onEdit={onEdit}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                {missing
                  ? t("inventory:kanban.missingTitle")
                  : t("inventory:kanban.card")}
              </DialogTitle>
              <DialogDescription>
                {missing
                  ? t("inventory:kanban.missingDescription")
                  : t("inventory:kanban.cardDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {missing ? null : card.isError ? (
                <LoadError onRetry={() => void card.refetch()} />
              ) : (
                <RowsSkeleton rows={3} />
              )}
            </DialogPanel>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CardBody({
  workspaceId,
  card,
  onClose,
  onEdit,
}: {
  workspaceId: string;
  card: KanbanCard;
  onClose: () => void;
  onEdit: (card: KanbanCard) => void;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const { canMoveStock, canAdjustStock } = useWorkspacePermission();
  const ask = useRequestRefill(workspaceId);
  const save = useSaveKanban(workspaceId);
  const remove = useDeleteKanban(workspaceId);
  const [printing, setPrinting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const key = useRef(submissionKey());
  const refill = card.openRefill;
  const transfer = card.action === "transfer";

  const request = () =>
    ask.mutate(
      { id: card.id, key: key.current },
      {
        onSuccess: ({ created }) => {
          key.current = submissionKey();
          toast.success(
            created
              ? transfer
                ? t("inventory:kanban.transferCreated")
                : card.action === "make"
                  ? t("inventory:kanban.workOrderCreated")
                  : card.action === "purchase"
                    ? t("inventory:kanban.purchaseOrderCreated")
                    : t("inventory:kanban.taskCreated")
              : t("inventory:kanban.alreadyAsked"),
          );
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("inventory:kanban.askFailed"))),
      },
    );
  const setActive = (active: boolean) =>
    save.mutate(
      { id: card.id, patch: { active } },
      {
        onError: (caught) =>
          toast.error(errorText(caught, t("inventory:kanban.saveFailed"))),
      },
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-muted-foreground text-sm">
            {card.number}
          </span>
          {stockItemCode(card.item)}
          {!card.active && (
            <Badge variant="outline">{t("inventory:kanban.off")}</Badge>
          )}
        </DialogTitle>
        <DialogDescription>{card.item.name}</DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
        <dl>
          <PropertyRow label={t("inventory:kanban.form.quantity")}>
            <span className="font-medium tabular-nums">
              {format(card.quantity, card.item.unitCode)}
            </span>
          </PropertyRow>
          <PropertyRow label={t("inventory:kanban.form.bin")}>
            {card.bin ? `${card.bin.code} · ${card.site.name}` : card.site.name}
          </PropertyRow>
          {card.fromBin && (
            <PropertyRow label={t("inventory:kanban.form.fromBin")}>
              {card.fromBin.code}
            </PropertyRow>
          )}
          <PropertyRow label={t("inventory:kanban.form.action")}>
            {transfer
              ? t("inventory:kanban.form.actionTransfer")
              : card.action === "make"
                ? t("inventory:kanban.form.actionMake")
                : card.action === "purchase"
                  ? card.supplier
                    ? t("inventory:kanban.purchaseFrom", {
                        supplier: card.supplier.name,
                      })
                    : t("inventory:kanban.form.actionPurchase")
                  : card.project
                    ? t("inventory:kanban.taskIn", {
                        project: card.project.name,
                      })
                    : t("inventory:kanban.form.actionTask")}
          </PropertyRow>
          {card.levelQuantity !== null && (
            <PropertyRow label={t("inventory:kanban.form.level")}>
              {format(card.levelQuantity, card.item.unitCode)}
            </PropertyRow>
          )}
          <PropertyRow label={t("inventory:kanban.lastAsked")}>
            {card.lastScannedAt ? (
              formatDateTime(card.lastScannedAt, i18n.language)
            ) : (
              <span className="text-muted-foreground">
                {t("inventory:kanban.never")}
              </span>
            )}
          </PropertyRow>
        </dl>
        {refill && (
          <p
            className="rounded-md border bg-card px-3 py-2.5 text-sm"
            aria-live="polite"
          >
            {t("inventory:kanban.waitingFor")}{" "}
            {refill.state === "hidden" ? (
              t("inventory:kanban.hiddenRefill")
            ) : refill.type === "task" ? (
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: refill.projectId ?? "",
                  taskId: refill.id,
                }}
                className={LINK}
              >
                {refill.label}
              </Link>
            ) : refill.type === "work_order" ? (
              <Link
                to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                params={{ workspaceId, orderId: refill.id }}
                className={LINK}
              >
                {refill.label}
              </Link>
            ) : refill.type === "purchase_order" ? (
              <Link
                to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                params={{ workspaceId, orderId: refill.id }}
                className={LINK}
              >
                {refill.label}
              </Link>
            ) : (
              <Link
                to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                params={{ workspaceId, documentId: refill.id }}
                className={LINK}
              >
                {refill.label}
              </Link>
            )}
          </p>
        )}
      </DialogPanel>
      <DialogFooter className="sm:items-center">
        <MoreActions
          actions={[
            {
              id: "print",
              label: t("inventory:kanban.printCard"),
              icon: QrCode,
              onSelect: () => setPrinting(true),
            },
            ...(canAdjustStock()
              ? [
                  {
                    id: "edit",
                    label: t("inventory:kanban.edit"),
                    icon: Pencil,
                    onSelect: () => {
                      onClose();
                      onEdit(card);
                    },
                  },
                  {
                    id: "active",
                    label: card.active
                      ? t("inventory:kanban.turnOff")
                      : t("inventory:kanban.turnOn"),
                    icon: Power,
                    onSelect: () => setActive(!card.active),
                  },
                  {
                    id: "delete",
                    label: t("inventory:kanban.delete"),
                    icon: Trash2,
                    destructive: true,
                    onSelect: () => setDeleting(true),
                  },
                ]
              : []),
          ]}
        />
        <span className="flex-1 max-sm:hidden" />
        <Button variant="outline" onClick={onClose}>
          {t("common:actions.close")}
        </Button>
        {canMoveStock() && card.active && !refill && (
          <Button loading={ask.isPending} onClick={request}>
            <RefreshCw aria-hidden />
            {t("inventory:kanban.ask")}
          </Button>
        )}
      </DialogFooter>
      <KanbanLabelsDialog
        workspaceId={workspaceId}
        cards={[card]}
        open={printing}
        onOpenChange={setPrinting}
      />
      <ConfirmDelete
        name={card.number}
        description={t("inventory:kanban.deleteDescription")}
        open={deleting}
        onOpenChange={setDeleting}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(card.id, {
            onSuccess: () => {
              setDeleting(false);
              onClose();
            },
            onError: (caught) => {
              setDeleting(false);
              toast.error(errorText(caught, t("inventory:kanban.saveFailed")));
            },
          })
        }
      />
    </>
  );
}
