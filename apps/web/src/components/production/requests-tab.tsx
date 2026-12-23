import { Link } from "@tanstack/react-router";
import { PackageOpen } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { BinPicker, QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import {
  EmptyState,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CompactDate } from "@/components/ui/compact-date";
import type { MaterialRequest } from "@/fetchers/production/extras";
import {
  useCancelMaterialRequest,
  useDeliverMaterialRequest,
} from "@/hooks/mutations/production/use-extras-mutations";
import { useStockBinOptions } from "@/hooks/queries/inventory/use-stock-options";
import { useMaterialRequests } from "@/hooks/queries/production/use-extras";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { warningCodes } from "./batches-tab";
import { useExplainPosting } from "./explain-posting";
import { plain } from "./order-ui";

// The warehouse's queue of material the floor asked for. Delivering
// posts one transfer to the line; who asked can cancel their own request.

type Status = MaterialRequest["status"];
const STATUSES: Status[] = ["open", "delivered", "cancelled"];

export function RequestsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const { canMoveStock, canReportWorkOrders } = useWorkspacePermission();
  const { user } = useAuth();
  const [status, setStatus] = useState<Status | null>("open");
  const [delivering, setDelivering] = useState<MaterialRequest | null>(null);
  const list = useMaterialRequests(workspaceId, status ? { status } : {});
  const rows = list.data?.requests ?? [];
  return (
    <>
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("production:requests.filterStatus")}
          value={status}
          noneLabel={t("production:requests.statusAll")}
          options={STATUSES.map((value) => ({
            value,
            label: t(`production:requests.status.${value}`),
          }))}
          onChange={(next) => setStatus(next as Status | null)}
        />
      </ListToolbar>
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<PackageOpen aria-hidden />}
          title={t("production:requests.emptyTitle")}
          description={t("production:requests.emptyDescription")}
        />
      ) : (
        <ListRows label={t("production:tabs.requests")}>
          {rows.map((request) => (
            <RequestRow
              key={request.id}
              workspaceId={workspaceId}
              request={request}
              mayDeliver={canMoveStock()}
              mayCancel={
                canMoveStock() ||
                (canReportWorkOrders() && request.requestedBy === user?.id)
              }
              onDeliver={() => setDelivering(request)}
            />
          ))}
        </ListRows>
      )}
      <DeliverDialog
        workspaceId={workspaceId}
        request={delivering}
        onClose={() => setDelivering(null)}
      />
    </>
  );
}

function RequestRow({
  workspaceId,
  request,
  mayDeliver,
  mayCancel,
  onDeliver,
}: {
  workspaceId: string;
  request: MaterialRequest;
  mayDeliver: boolean;
  mayCancel: boolean;
  onDeliver: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const cancel = useCancelMaterialRequest(workspaceId);
  const explain = useExplainPosting();
  const [cancelling, setCancelling] = useState(false);
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-medium">{request.number}</span>
          <span className="tabular-nums">
            {format(request.quantity, request.item.unit)}
          </span>
          <span className="truncate">
            {request.item.number} · {request.item.name}
          </span>
          {request.status !== "open" && (
            <Badge
              size="sm"
              variant={request.status === "delivered" ? "success" : "secondary"}
            >
              {t(`production:requests.status.${request.status}`)}
            </Badge>
          )}
        </div>
        <MetaLine
          className="text-sm"
          parts={[
            request.workOrderId && request.workOrderNumber && (
              <Link
                key="order"
                className="underline-offset-2 hover:underline"
                to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                params={{ workspaceId, orderId: request.workOrderId }}
              >
                {request.workOrderNumber}
              </Link>
            ),
            request.operationName,
            request.workCenterName,
            request.toBinCode &&
              t("production:requests.to", { bin: request.toBinCode }),
            request.requestedByName,
            <CompactDate key="at" value={request.requestedAt} />,
            request.note,
          ]}
        />
      </div>
      {request.status === "open" && (
        <div className="flex flex-wrap gap-2">
          {mayDeliver && (
            <Button size="sm" onClick={onDeliver}>
              {t("production:requests.deliver")}
            </Button>
          )}
          {mayCancel && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCancelling(true)}
            >
              {t("production:requests.cancel")}
            </Button>
          )}
        </div>
      )}
      <ConfirmStep
        title={t("production:requests.cancelTitle", { number: request.number })}
        description={t("production:requests.cancelDescription")}
        action={t("production:requests.cancelAction")}
        destructive
        open={cancelling}
        onOpenChange={setCancelling}
        pending={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(
            { requestId: request.id, reason: null },
            {
              onSuccess: () => setCancelling(false),
              onError: (caught) => toast.error(explain(caught)),
            },
          )
        }
      />
    </li>
  );
}

function DeliverDialog({
  workspaceId,
  request,
  onClose,
}: {
  workspaceId: string;
  request: MaterialRequest | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const deliver = useDeliverMaterialRequest(workspaceId);
  const explain = useExplainPosting();
  const [fromBinId, setFromBinId] = useState<string | null>(null);
  const [toBinId, setToBinId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [lots, setLots] = useState<LotLine[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The dialog opens on what was asked for, so most of the time one click
  // is enough.
  const [filledFor, setFilledFor] = useState<string | null>(null);
  if (request && request.id !== filledFor) {
    setFilledFor(request.id);
    setFromBinId(null);
    setToBinId(request.toBinId);
    setQuantity(plain(request.quantity));
    setLots([]);
    setWarnings([]);
    setError(null);
  }
  const reset = () => setFilledFor(null);
  // The one place that has it is where it comes from.
  const places = useStockBinOptions(
    workspaceId,
    { siteId: request?.siteId ?? undefined, itemId: request?.item.id },
    Boolean(request?.siteId),
  );
  const holding = (places.data?.bins ?? []).filter(
    (bin) => Number(bin.onHand ?? 0) > 0 && bin.id !== toBinId,
  );
  const usual =
    request && holding.length === 1 ? (holding[0]?.id ?? null) : null;
  const from = fromBinId ?? usual;
  const lotsOn = useWorkspaceApps(workspaceId).isEnabled("lots");
  const tracked =
    lotsOn &&
    (request?.item.tracking === "batch" || request?.item.tracking === "serial");
  /** A changed field: what was accepted was about the old ones. */
  const change =
    <Value,>(set: (value: Value) => void) =>
    (value: Value) => {
      set(value);
      setWarnings([]);
    };
  return (
    <FormDialog
      open={!!request}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
      title={t("production:requests.deliverTitle", {
        number: request?.number ?? "",
      })}
      description={t("production:requests.deliverDescription")}
      submitLabel={t("production:requests.deliver")}
      submitDisabled={
        !from ||
        !toBinId ||
        !isQuantity(quantity) ||
        (tracked && !lotsComplete(quantity, lots, "out"))
      }
      pending={deliver.isPending}
      error={error}
      onSubmit={() => {
        if (!request) return;
        setError(null);
        deliver.mutate(
          {
            requestId: request.id,
            fromBinId: from,
            toBinId,
            quantity,
            ...(tracked && { lots: lotInputs(lots) }),
            acknowledgedWarnings: warnings,
          },
          {
            onSuccess: (done) => {
              toast.success(
                t("production:requests.delivered", { number: done.number }),
              );
              reset();
              onClose();
            },
            onError: (caught) => {
              const codes = warningCodes(caught);
              if (codes.length > 0) setWarnings(codes);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      {request && (
        <>
          <p className="text-sm">
            {request.item.number} · {request.item.name}
          </p>
          <FormField id={`${id}-from`} label={t("production:requests.from")}>
            <BinPicker
              id={`${id}-from`}
              workspaceId={workspaceId}
              siteId={request.siteId}
              itemId={request.item.id}
              unitCode={request.item.unit}
              value={from}
              onChange={change<string | null>((binId) => {
                setFromBinId(binId);
                setLots([]);
              })}
            />
          </FormField>
          <FormField id={`${id}-to`} label={t("production:requests.toLabel")}>
            <BinPicker
              id={`${id}-to`}
              workspaceId={workspaceId}
              siteId={request.siteId}
              value={toBinId}
              onChange={change<string | null>(setToBinId)}
            />
          </FormField>
          <FormField
            id={`${id}-quantity`}
            label={t("production:extras.quantity")}
            hint={t("production:requests.quantityHint", {
              quantity: format(request.quantity, request.item.unit),
            })}
          >
            <QuantityInput
              id={`${id}-quantity`}
              value={quantity}
              onChange={change(setQuantity)}
              unitCode={request.item.unit}
            />
          </FormField>
          {tracked && isQuantity(quantity) && (
            <LotLinesField
              workspaceId={workspaceId}
              itemId={request.item.id}
              siteId={request.siteId}
              binId={from ?? "none"}
              direction="out"
              quantity={quantity}
              value={lots}
              onChange={change(setLots)}
              moving
            />
          )}
        </>
      )}
    </FormDialog>
  );
}
