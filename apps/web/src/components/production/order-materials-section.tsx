import { compareDecimal } from "@margaya/apps";
import {
  ClipboardList,
  Ellipsis,
  PackageMinus,
  Pencil,
  Plus,
  ScanLine,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  inventoryErrorText,
  useSubmissionKey,
} from "@/components/inventory/count-errors";
import { BinPicker, stockItemCode } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  OrderMaterial,
  OrderMaterials,
} from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import { useOrderMaterials } from "@/hooks/queries/production/use-materials";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { MaterialFormDialog } from "./material-form-dialog";
import { MaterialIssueDialog, type MoveMode } from "./material-issue-dialog";
import {
  byLot,
  isEditable,
  isMovable,
  type MaterialOrder,
} from "./material-ui";
import { ScanIssue } from "./scan-issue";
import { StockDocumentLink, StockMoves } from "./stock-moves";

const above = (value: string) => compareDecimal(value, "0") > 0;

type Open =
  | { kind: "move"; mode: MoveMode; materialId: string | null }
  | { kind: "form"; material: OrderMaterial | null }
  | { kind: "remove"; material: OrderMaterial }
  | { kind: "scan" }
  | { kind: "pick" };

/** "Materials" of a work order: what it needs, what it has, and what moves. */
export function OrderMaterialsSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: MaterialOrder;
}) {
  const { t } = useTranslation();
  const query = useOrderMaterials(workspaceId, order.id);
  const { canReportWorkOrders, canUpdateWorkOrders, canMoveStock } =
    useWorkspacePermission();
  const { remove } = useMaterialMutations(workspaceId, order.id);
  // Kept while a dialog closes, so its words don't change on the way out.
  const [dialog, setDialog] = useState<Open | null>(null);
  const [open, setOpen] = useState(false);
  const show = (next: Open) => {
    setDialog(next);
    setOpen(true);
  };
  const isOpen = (kind: Open["kind"]) => open && dialog?.kind === kind;

  const { data } = query;
  const materials = data?.materials ?? [];
  const moves = isMovable(order) && canReportWorkOrders();
  const edits = isEditable(order) && canUpdateWorkOrders();
  const hasIssued = materials.some((material) => above(material.issued));
  const picks =
    isMovable(order) &&
    canMoveStock() &&
    data?.inventory === true &&
    materials.some((material) => above(material.remaining));
  const addIcon = <Plus aria-hidden />;

  return (
    <RecordSection
      id="order-materials"
      title={t("production:materials.title")}
      actions={
        data && (
          <>
            {moves && materials.length > 0 && (
              <>
                {data.inventory && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => show({ kind: "scan" })}
                  >
                    <ScanLine aria-hidden />
                    {t("production:materials.scan.action")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    show({ kind: "move", mode: "issue", materialId: null })
                  }
                >
                  <PackageMinus aria-hidden />
                  {t("production:materials.issue")}
                </Button>
              </>
            )}
            {edits && !moves && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => show({ kind: "form", material: null })}
              >
                {addIcon}
                {t("production:materials.form.addTitle")}
              </Button>
            )}
            {((moves && (edits || hasIssued)) || picks) && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("production:materials.more")}
                      title={t("production:materials.more")}
                    />
                  }
                >
                  <Ellipsis aria-hidden />
                </MenuTrigger>
                <MenuPopup align="end">
                  {moves && hasIssued && (
                    <MenuItem
                      onClick={() =>
                        show({ kind: "move", mode: "return", materialId: null })
                      }
                    >
                      <Undo2 aria-hidden />
                      {t("production:materials.returnMaterial")}
                    </MenuItem>
                  )}
                  {picks && (
                    <MenuItem onClick={() => show({ kind: "pick" })}>
                      <ClipboardList aria-hidden />
                      {t("production:materials.picking.action")}
                    </MenuItem>
                  )}
                  {moves && edits && (
                    <MenuItem
                      onClick={() => show({ kind: "form", material: null })}
                    >
                      {addIcon}
                      {t("production:materials.form.addTitle")}
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
            )}
          </>
        )
      }
    >
      {query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !data ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : materials.length === 0 ? (
        <SectionEmpty>{t("production:materials.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {materials.map((material) => (
            <MaterialRow
              key={material.id}
              data={data}
              material={material}
              moves={moves}
              edits={edits}
              onIssue={() =>
                data.requireTrackedScan && byLot(data, material.item.tracking)
                  ? show({ kind: "scan" })
                  : show({
                      kind: "move",
                      mode: "issue",
                      materialId: material.id,
                    })
              }
              onReturn={() =>
                show({
                  kind: "move",
                  mode: "return",
                  materialId: material.id,
                })
              }
              onEdit={() => show({ kind: "form", material })}
              onRemove={() => show({ kind: "remove", material })}
            />
          ))}
        </SectionList>
      )}
      {data && data.pickingLists.length > 0 && (
        <PickingLists workspaceId={workspaceId} lists={data.pickingLists} />
      )}
      {data && (
        <StockMoves
          workspaceId={workspaceId}
          order={order}
          documents={data.documents}
          inventory={data.inventory}
        />
      )}
      {data && dialog?.kind === "move" && (
        <MaterialIssueDialog
          workspaceId={workspaceId}
          order={order}
          data={data}
          mode={dialog.mode}
          materialId={dialog.materialId}
          open={isOpen("move")}
          onOpenChange={setOpen}
        />
      )}
      {data && dialog?.kind === "form" && (
        <MaterialFormDialog
          workspaceId={workspaceId}
          order={order}
          inventory={data.inventory}
          material={dialog.material}
          open={isOpen("form")}
          onOpenChange={setOpen}
        />
      )}
      {dialog?.kind === "remove" && (
        <ConfirmDelete
          name={dialog.material.item.name}
          title={t("production:materials.removeTitle", {
            name: dialog.material.item.name,
          })}
          action={t("production:materials.remove")}
          description={t("production:materials.removeDescription")}
          open={isOpen("remove")}
          onOpenChange={setOpen}
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(dialog.material.id, {
              onSuccess: () => setOpen(false),
              onError: (caught) =>
                toast.error(
                  inventoryErrorText(caught, t("production:materials.failed")),
                ),
            })
          }
        />
      )}
      {dialog?.kind === "pick" && (
        <PickingDialog
          workspaceId={workspaceId}
          order={order}
          operations={pickOperations(materials)}
          open={isOpen("pick")}
          onOpenChange={setOpen}
        />
      )}
      {dialog?.kind === "scan" && (
        <Dialog open={isOpen("scan")} onOpenChange={setOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t("production:materials.scan.title")}</DialogTitle>
              <DialogDescription>
                {t("production:materials.scan.description", {
                  number: order.number,
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="pb-6">
              <ScanIssue workspaceId={workspaceId} orderId={order.id} />
            </DialogPanel>
          </DialogContent>
        </Dialog>
      )}
    </RecordSection>
  );
}

function MaterialRow({
  data,
  material,
  moves,
  edits,
  onIssue,
  onReturn,
  onEdit,
  onRemove,
}: {
  data: OrderMaterials;
  material: OrderMaterial;
  moves: boolean;
  edits: boolean;
  onIssue: () => void;
  onReturn: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { item, stock } = material;
  const issued = above(material.issued);
  const done = !above(material.remaining);
  const menu = moves || edits;
  const tracked = byLot(data, item.tracking);
  return (
    <li className="flex items-start gap-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 space-y-0.5">
          <p className="break-words font-medium text-sm leading-5">
            {item.name}
          </p>
          <MetaLine
            parts={[
              <span key="code" className="font-mono">
                {stockItemCode(item)}
              </span>,
              t("production:materials.each", {
                quantity: format(material.quantityPer, item.unit),
              }),
              above(material.scrapPercent) &&
                t("production:materials.lossOf", {
                  percent: format(material.scrapPercent),
                }),
              material.operation?.name,
              material.bin?.code,
              material.consume === "backflush" &&
                t("production:materials.automatic"),
            ]}
          />
          {material.note && (
            <p className="break-words text-muted-foreground text-xs">
              {material.note}
            </p>
          )}
          {tracked && material.lots.length > 0 && (
            <ul
              className="flex flex-wrap gap-1 pt-0.5"
              aria-label={t("production:materials.lotsOnOrder")}
            >
              {material.lots.map((lot) => (
                <li key={lot.lotId}>
                  <Badge variant="outline" className="font-normal">
                    <span className="font-mono">{lot.number}</span>
                    {item.tracking === "batch" && (
                      <span className="text-muted-foreground">
                        {format(lot.quantity, item.unit)}
                      </span>
                    )}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 sm:flex-col sm:items-end sm:gap-0.5">
          <span
            className={cn(
              "text-sm tabular-nums",
              done && "text-muted-foreground",
            )}
          >
            {t("production:materials.issuedOf", {
              issued: format(material.issued),
              required: format(material.required, item.unit),
            })}
          </span>
          {stock && !done && (
            <span
              className={cn(
                "text-xs tabular-nums",
                stock.short
                  ? "font-medium text-warning-foreground"
                  : "text-muted-foreground",
              )}
            >
              {stock.short
                ? t("production:materials.short", {
                    quantity: format(stock.available, item.unit),
                  })
                : t("production:materials.available", {
                    quantity: format(stock.available, item.unit),
                  })}
            </span>
          )}
        </div>
      </div>
      {menu && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("production:materials.actionsFor", {
                  name: item.name,
                })}
              />
            }
          >
            <Ellipsis aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {moves && (
              <MenuItem onClick={onIssue}>
                <PackageMinus aria-hidden />
                {t("production:materials.issue")}
              </MenuItem>
            )}
            {moves && issued && (
              <MenuItem onClick={onReturn}>
                <Undo2 aria-hidden />
                {t("production:materials.return")}
              </MenuItem>
            )}
            {edits && (
              <MenuItem onClick={onEdit}>
                <Pencil aria-hidden />
                {t("production:materials.edit")}
              </MenuItem>
            )}
            {edits && !issued && (
              <>
                <MenuSeparator />
                <MenuItem variant="destructive" onClick={onRemove}>
                  <Trash2 aria-hidden />
                  {t("production:materials.remove")}
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      )}
    </li>
  );
}

function PickingLists({
  workspaceId,
  lists,
}: {
  workspaceId: string;
  lists: OrderMaterials["pickingLists"];
}) {
  const { t } = useTranslation();
  const { canReadStock } = useWorkspacePermission();
  const opens = canReadStock();
  const shown = lists.filter((list) => list.status !== "voided");
  if (shown.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
      {t("production:materials.picking.lists")}
      {shown.map((list) => (
        <span key={list.id} className="inline-flex items-center gap-1.5">
          <StockDocumentLink
            workspaceId={workspaceId}
            id={list.id}
            number={list.number}
            opens={opens}
          />
          <Badge variant="secondary">
            {list.status === "posted"
              ? t("production:materials.picking.done")
              : t("production:materials.picking.open")}
          </Badge>
        </span>
      ))}
    </p>
  );
}

/** The operations the order's material is planned at, once each. */
export function pickOperations(
  materials: readonly { operation: { id: string; name: string } | null }[],
) {
  const seen = new Map<string, { id: string; name: string }>();
  for (const { operation } of materials) {
    if (operation && !seen.has(operation.id)) seen.set(operation.id, operation);
  }
  return [...seen.values()];
}

/** Makes a picking list: a transfer draft that brings the rest to the line. */
function PickingDialog({
  workspaceId,
  order,
  operations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: MaterialOrder;
  operations: { id: string; name: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { pick } = useMaterialMutations(workspaceId, order.id);
  const submission = useSubmissionKey();
  const [binId, setBinId] = useState<string | null>(null);
  // One operation's material only, or the whole order's.
  const [operationId, setOperationId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (pick.isPending) return;
    setError(null);
    try {
      const made = await pick.mutateAsync({
        toBinId: binId,
        ...(operationId ? { operationId } : {}),
        idempotencyKey: submission.keyFor(
          `${binId ?? "line"}:${operationId ?? "all"}`,
        ),
      });
      submission.settle();
      onOpenChange(false);
      toast.success(
        t("production:materials.picking.made", { number: made.number }),
      );
      if (made.short.length > 0) {
        toast.warning(
          t("production:materials.picking.short", {
            items: made.short.map((line) => line.item).join(", "),
          }),
        );
      }
    } catch (caught) {
      submission.settle(caught);
      setError(inventoryErrorText(caught, t("production:materials.failed")));
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:materials.picking.title")}
      description={t("production:materials.picking.description")}
      submitLabel={t("production:materials.picking.submit")}
      pending={pick.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id="picking-bin" label={t("production:materials.picking.to")}>
        <BinPicker
          id="picking-bin"
          workspaceId={workspaceId}
          siteId={order.site?.id ?? null}
          noneLabel={t("production:materials.picking.workCenter")}
          value={binId}
          onChange={setBinId}
        />
      </FormField>
      {operations.length > 0 && (
        <FormField
          id="picking-operation"
          label={t("production:materials.picking.operation")}
        >
          <OptionSelect
            id="picking-operation"
            value={operationId}
            onChange={setOperationId}
            noneLabel={t("production:materials.picking.allOperations")}
            options={operations.map((one) => ({
              value: one.id,
              label: one.name,
            }))}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
