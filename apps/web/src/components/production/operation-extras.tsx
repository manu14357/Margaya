import { compareDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import {
  BookOpenCheck,
  PackagePlus,
  Recycle,
  Truck,
  Undo2,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MenuItem } from "@/components/ui/menu";
import type { OperationExtras } from "@/fetchers/production/extras";
import type { FloorOperation } from "@/fetchers/production/floor";
import {
  useAcceptInstruction,
  useCancelOutside,
  useRequestMaterial,
  useReversePartScrap,
  useScrapParts,
  useSendOutside,
} from "@/hooks/mutations/production/use-extras-mutations";
import {
  useOperationExtras,
  useProcessSuppliers,
} from "@/hooks/queries/production/use-extras";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import { useExplainPosting } from "./explain-posting";
import { OperationBatchCard } from "./operation-batch";
import { orNull } from "./order-ui";
import { useWhen } from "./use-when";

// What else applies at an operation on the floor: a newer instruction
// to accept, work out at a supplier, material to ask the warehouse for, and
// parts spoiled here. Each part shows only when it applies and the person
// may use it. A shared device asks for material and scraps parts; for the
// rest it says how things are (apps/api/src/shared-device/scope.ts).

/** Whether this person may send the operation's work to a supplier now. */
function useMaySendOutside(
  workspaceId: string,
  status: string,
  data: OperationExtras | undefined,
): boolean {
  const { canUpdateWorkOrders, canCreatePurchaseOrders } =
    useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  const apps = useWorkspaceApps(workspaceId);
  return Boolean(
    data?.isOutside &&
      (!data.outside || data.outside.status === "cancelled") &&
      canUpdateWorkOrders() &&
      !onDevice &&
      canCreatePurchaseOrders() &&
      apps.isEnabled("purchasing") &&
      status !== "done" &&
      status !== "cancelled",
  );
}

/** "Send to supplier" in an operation's menu: looked up once it opens. */
export function SendOutsideMenuItem({
  workspaceId,
  operation,
  onSend,
}: {
  workspaceId: string;
  operation: { id: string; status: string };
  onSend: () => void;
}) {
  const { t } = useTranslation();
  const extras = useOperationExtras(workspaceId, operation.id);
  if (!useMaySendOutside(workspaceId, operation.status, extras.data)) {
    return null;
  }
  return (
    <MenuItem onClick={onSend}>
      <Truck aria-hidden />
      {t("production:extras.outside.send")}
    </MenuItem>
  );
}

/** The floor's dialog, for an operation of a work order's page. */
export function SendOperationOutside({
  workspaceId,
  operation,
  unit,
  open,
  onClose,
}: {
  workspaceId: string;
  operation: { id: string; targetQuantity: string };
  unit: string;
  open: boolean;
  onClose: () => void;
}) {
  const extras = useOperationExtras(workspaceId, operation.id);
  return (
    <SendOutsideDialog
      open={open}
      onClose={onClose}
      ref_={{ workspaceId, operationId: operation.id }}
      processId={extras.data?.processId ?? null}
      unit={unit}
      target={operation.targetQuantity}
    />
  );
}

type Props = {
  workspaceId: string;
  operation: FloorOperation;
  working: boolean;
};

export function OperationExtrasPanel({
  workspaceId,
  operation,
  working,
}: Props) {
  const { t } = useTranslation();
  const extras = useOperationExtras(workspaceId, operation.id);
  const { canUpdateWorkOrders, canReportWorkOrders } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  const apps = useWorkspaceApps(workspaceId);
  const maySend = useMaySendOutside(workspaceId, operation.status, extras.data);
  const [dialog, setDialog] = useState<"outside" | "request" | "scrap" | null>(
    null,
  );
  const data = extras.data;
  if (!data) return null;
  const maySupervise = canUpdateWorkOrders() && !onDevice;
  const ref = { workspaceId, operationId: operation.id };
  // The warehouse brings only what is kept in stock.
  const stocked = data.materials.filter((material) => material.stocked);
  const mayRequest =
    working &&
    canReportWorkOrders() &&
    apps.isEnabled("inventory") &&
    stocked.length > 0;
  const mayScrap =
    working && canReportWorkOrders() && data.materials.length > 0;
  const nothing =
    !data.newerInstruction &&
    !data.isOutside &&
    !data.batch &&
    !mayRequest &&
    !mayScrap &&
    data.partScraps.length === 0;
  if (nothing) return null;

  return (
    <section
      aria-label={t("production:extras.label")}
      className="flex min-w-0 flex-col gap-3"
    >
      {data.newerInstruction && (
        <NewerInstruction
          ref_={ref}
          newer={data.newerInstruction}
          mayAccept={maySupervise}
        />
      )}
      {data.batch && (
        <OperationBatchCard workspaceId={workspaceId} batch={data.batch} />
      )}
      {data.isOutside && (
        <OutsideCard
          workspaceId={workspaceId}
          extras={data}
          maySend={maySend}
          mayCancel={maySupervise}
          onSend={() => setDialog("outside")}
          ref_={ref}
        />
      )}
      {(mayRequest || mayScrap) && (
        <div className="flex flex-wrap gap-2">
          {mayRequest && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog("request")}
            >
              <PackagePlus aria-hidden />
              {t("production:extras.request.open")}
            </Button>
          )}
          {mayScrap && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog("scrap")}
            >
              <Recycle aria-hidden />
              {t("production:extras.scrap.open")}
            </Button>
          )}
        </div>
      )}
      {data.partScraps.length > 0 && (
        <PartScrapList
          workspaceId={workspaceId}
          orderId={operation.order.id}
          scraps={data.partScraps}
          mayReverse={maySupervise}
        />
      )}
      <SendOutsideDialog
        open={dialog === "outside"}
        onClose={() => setDialog(null)}
        ref_={ref}
        processId={data.processId}
        unit={operation.item.unit}
        target={operation.targetQuantity}
      />
      <RequestMaterialDialog
        open={dialog === "request"}
        onClose={() => setDialog(null)}
        ref_={ref}
        materials={stocked}
      />
      <ScrapPartsDialog
        open={dialog === "scrap"}
        onClose={() => setDialog(null)}
        reasons={operation.reasons.scrap}
        ref_={ref}
        materials={data.materials}
      />
    </section>
  );
}

type Ref = { workspaceId: string; operationId: string };

function NewerInstruction({
  ref_,
  newer,
  mayAccept,
}: {
  ref_: Ref;
  newer: NonNullable<OperationExtras["newerInstruction"]>;
  mayAccept: boolean;
}) {
  const { t } = useTranslation();
  const accept = useAcceptInstruction(ref_);
  const explain = useExplainPosting();
  return (
    <Alert variant="info">
      <BookOpenCheck aria-hidden />
      <AlertTitle>
        {t("production:extras.instruction.title", { name: newer.name })}
      </AlertTitle>
      <AlertDescription>
        {t("production:extras.instruction.description", {
          current: newer.currentVersion,
          version: newer.version,
        })}
      </AlertDescription>
      {mayAccept && (
        <AlertAction>
          <Button
            variant="outline"
            size="xs"
            loading={accept.isPending}
            onClick={() =>
              accept.mutate(undefined, {
                onSuccess: () =>
                  toast.success(t("production:extras.instruction.done")),
                onError: (caught) => toast.error(explain(caught)),
              })
            }
          >
            {t("production:extras.instruction.accept", {
              version: newer.version,
            })}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

function OutsideCard({
  workspaceId,
  extras,
  maySend,
  mayCancel,
  onSend,
  ref_,
}: {
  workspaceId: string;
  extras: OperationExtras;
  maySend: boolean;
  mayCancel: boolean;
  onSend: () => void;
  ref_: Ref;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { canReadPurchaseOrders } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  const cancel = useCancelOutside(ref_);
  const explain = useExplainPosting();
  const [cancelling, setCancelling] = useState(false);
  const outside = extras.outside;
  const live = outside && outside.status !== "cancelled";
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 items-start gap-2">
        <Truck
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0 text-sm">
          {live ? (
            <>
              <p className="font-medium">
                {t("production:extras.outside.at", {
                  supplier: outside.supplierName,
                })}{" "}
                <Badge
                  variant={outside.status === "received" ? "success" : "info"}
                  size="sm"
                >
                  {t(`production:extras.outside.status.${outside.status}`)}
                </Badge>
              </p>
              <p className="text-muted-foreground">
                {t("production:extras.outside.back", {
                  received: format(outside.receivedQuantity),
                  quantity: format(outside.quantity),
                })}
                {outside.purchaseOrderNumber && (
                  <>
                    {" · "}
                    {outside.purchaseOrderId &&
                    canReadPurchaseOrders() &&
                    !onDevice ? (
                      <Link
                        className="underline-offset-2 hover:underline"
                        to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                        params={{
                          workspaceId,
                          orderId: outside.purchaseOrderId,
                        }}
                      >
                        {outside.purchaseOrderNumber}
                      </Link>
                    ) : (
                      outside.purchaseOrderNumber
                    )}
                  </>
                )}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">
              {t("production:extras.outside.none")}
            </p>
          )}
        </div>
      </div>
      {maySend && !live && (
        <Button size="sm" onClick={onSend}>
          {t("production:extras.outside.send")}
        </Button>
      )}
      {live &&
        outside.status === "ordered" &&
        mayCancel &&
        compareDecimal(outside.receivedQuantity, "0") === 0 && (
          <Button variant="ghost" size="sm" onClick={() => setCancelling(true)}>
            {t("production:extras.outside.cancel")}
          </Button>
        )}
      <ConfirmStep
        title={t("production:extras.outside.cancelTitle")}
        description={t("production:extras.outside.cancelDescription")}
        action={t("production:extras.outside.cancel")}
        open={cancelling}
        onOpenChange={setCancelling}
        pending={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(undefined, {
            onSuccess: () => setCancelling(false),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </div>
  );
}

function SendOutsideDialog({
  open,
  onClose,
  ref_,
  processId,
  unit,
  target,
}: {
  open: boolean;
  onClose: () => void;
  ref_: Ref;
  processId: string | null;
  unit: string;
  target: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const suppliers = useProcessSuppliers(ref_.workspaceId, processId, open);
  const send = useSendOutside(ref_);
  const explain = useExplainPosting();
  const [picked, setPicked] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  useWhen(open, () => {
    setPicked(null);
    setQuantity("");
    setError(null);
  });
  const options = (suppliers.data?.processes ?? []).map((one) => ({
    value: one.supplierId,
    label:
      one.leadDays > 0
        ? t("production:extras.outside.supplierOption", {
            name: one.supplierName,
            days: one.leadDays,
          })
        : one.supplierName,
  }));
  // The only one who does it needs no choosing.
  const supplierId =
    picked ?? (options.length === 1 ? options[0]?.value : null);
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("production:extras.outside.title")}
      description={t("production:extras.outside.description")}
      submitLabel={t("production:extras.outside.submit")}
      submitDisabled={!supplierId || (quantity !== "" && !isQuantity(quantity))}
      pending={send.isPending}
      error={error}
      onSubmit={() => {
        if (!supplierId) return;
        setError(null);
        send.mutate(
          { supplierId, ...(quantity && { quantity }) },
          {
            onSuccess: (done) => {
              toast.success(
                t("production:extras.outside.done", {
                  number: done.purchaseOrderNumber,
                }),
              );
              onClose();
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-supplier`}
        label={t("production:extras.outside.supplier")}
        hint={
          suppliers.data && options.length === 0
            ? t("production:extras.outside.noSuppliers")
            : undefined
        }
      >
        <OptionSelect
          id={`${id}-supplier`}
          value={supplierId ?? null}
          onChange={setPicked}
          options={options}
          noneLabel={t("production:extras.outside.chooseSupplier")}
        />
      </FormField>
      <FormField
        id={`${id}-quantity`}
        label={t("production:extras.quantity")}
        hint={t("production:extras.outside.quantityHint", { quantity: target })}
      >
        <QuantityInput
          id={`${id}-quantity`}
          value={quantity}
          onChange={setQuantity}
          unitCode={unit}
        />
      </FormField>
    </FormDialog>
  );
}

function RequestMaterialDialog({
  open,
  onClose,
  ref_,
  materials,
}: {
  open: boolean;
  onClose: () => void;
  ref_: Ref;
  materials: OperationExtras["materials"];
}) {
  const { t } = useTranslation();
  const id = useId();
  const request = useRequestMaterial(ref_);
  const explain = useExplainPosting();
  const [itemId, setItemId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  useWhen(open, () => {
    setItemId(null);
    setQuantity("");
    setNote("");
    setError(null);
  });
  const items = [...new Map(materials.map((m) => [m.itemId, m])).values()];
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("production:extras.request.title")}
      description={t("production:extras.request.description")}
      submitLabel={t("production:extras.request.submit")}
      submitDisabled={!itemId || !isQuantity(quantity)}
      pending={request.isPending}
      error={error}
      onSubmit={() => {
        if (!itemId) return;
        setError(null);
        const input = { itemId, quantity, note: orNull(note) };
        request.mutate(
          {
            ...input,
            key: submission.keyFor(JSON.stringify([ref_.operationId, input])),
          },
          {
            onSuccess: (done) => {
              submission.settle();
              toast.success(
                t("production:extras.request.done", { number: done.number }),
              );
              onClose();
            },
            onError: (caught) => {
              submission.settle(caught);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      <FormField id={`${id}-item`} label={t("production:extras.item")}>
        <OptionSelect
          id={`${id}-item`}
          value={itemId}
          onChange={setItemId}
          noneLabel={t("production:extras.chooseItem")}
          options={items.map((m) => ({
            value: m.itemId,
            label: `${m.itemNumber} · ${m.itemName}`,
          }))}
        />
      </FormField>
      <FormField id={`${id}-quantity`} label={t("production:extras.quantity")}>
        <QuantityInput
          id={`${id}-quantity`}
          value={quantity}
          onChange={setQuantity}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("production:extras.note")}>
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function ScrapPartsDialog({
  open,
  onClose,
  reasons,
  ref_,
  materials,
}: {
  open: boolean;
  onClose: () => void;
  reasons: FloorOperation["reasons"]["scrap"];
  ref_: Ref;
  materials: OperationExtras["materials"];
}) {
  const { t } = useTranslation();
  const id = useId();
  const scrap = useScrapParts(ref_);
  const explain = useExplainPosting();
  const [materialId, setMaterialId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  useWhen(open, () => {
    setMaterialId(null);
    setQuantity("");
    setReasonId(null);
    setNote("");
    setError(null);
  });
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("production:extras.scrap.title")}
      description={t("production:extras.scrap.description")}
      submitLabel={t("production:extras.scrap.submit")}
      submitDisabled={
        !materialId || !isQuantity(quantity) || (!reasonId && !note.trim())
      }
      pending={scrap.isPending}
      error={error}
      onSubmit={() => {
        if (!materialId) return;
        setError(null);
        const input = { materialId, quantity, reasonId, note: orNull(note) };
        scrap.mutate(
          {
            ...input,
            key: submission.keyFor(JSON.stringify([ref_.operationId, input])),
          },
          {
            onSuccess: () => {
              submission.settle();
              toast.success(t("production:extras.scrap.done"));
              onClose();
            },
            onError: (caught) => {
              submission.settle(caught);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      <FormField id={`${id}-material`} label={t("production:extras.item")}>
        <OptionSelect
          id={`${id}-material`}
          value={materialId}
          onChange={setMaterialId}
          noneLabel={t("production:extras.chooseItem")}
          options={materials.map((m) => ({
            value: m.id,
            label: `${m.itemNumber} · ${m.itemName}`,
          }))}
        />
      </FormField>
      <FormField id={`${id}-quantity`} label={t("production:extras.quantity")}>
        <QuantityInput
          id={`${id}-quantity`}
          value={quantity}
          onChange={setQuantity}
        />
      </FormField>
      {reasons.length > 0 && (
        <FormField
          id={`${id}-reason`}
          label={t("production:extras.scrap.reason")}
        >
          <OptionSelect
            id={`${id}-reason`}
            value={reasonId}
            onChange={setReasonId}
            noneLabel={t("production:extras.scrap.noReason")}
            options={reasons.map((reason) => ({
              value: reason.id,
              label: reason.name,
            }))}
          />
        </FormField>
      )}
      <FormField
        id={`${id}-note`}
        label={t("production:extras.note")}
        hint={t("production:extras.scrap.noteHint")}
      >
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

export function PartScrapList({
  workspaceId,
  orderId,
  scraps,
  mayReverse,
}: {
  workspaceId: string;
  orderId: string;
  scraps: OperationExtras["partScraps"];
  mayReverse: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const reverse = useReversePartScrap(workspaceId, orderId);
  const explain = useExplainPosting();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="font-medium text-sm">
        {t("production:extras.scrap.list")}
      </h3>
      <ul className="divide-y rounded-lg border text-sm">
        {scraps.map((scrap) => (
          <li
            key={scrap.id}
            className="flex min-w-0 items-center justify-between gap-3 px-3 py-2"
          >
            <span
              className={
                scrap.reversed
                  ? "min-w-0 text-muted-foreground line-through"
                  : "min-w-0"
              }
            >
              <span className="tabular-nums">{format(scrap.quantity)}</span>{" "}
              {scrap.itemNumber} · {scrap.itemName}
              {(scrap.reason ?? scrap.note) && (
                <span className="text-muted-foreground">
                  {" "}
                  · {scrap.reason ?? scrap.note}
                </span>
              )}
            </span>
            {mayReverse && !scrap.reversed && (
              <Button
                variant="ghost"
                size="xs"
                aria-label={t("production:extras.scrap.reverse")}
                loading={reverse.isPending && reverse.variables === scrap.id}
                onClick={() =>
                  reverse.mutate(scrap.id, {
                    onError: (caught) => toast.error(explain(caught)),
                  })
                }
              >
                <Undo2 aria-hidden />
                <span className="max-sm:sr-only">
                  {t("production:extras.scrap.reverse")}
                </span>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
