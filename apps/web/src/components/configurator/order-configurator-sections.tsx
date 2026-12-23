import { PackageCheck, SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
  SectionList,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  clearOrderConfiguration,
  configureOrder,
  receiveOrderOutput,
  type WorkOrderOutput,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  useConfiguratorFamily,
  useOrderConfiguration,
  useOrderOutputs,
} from "@/hooks/queries/configurator/use-configurator";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { ConfigurationSummary } from "./configurator-ui";
import { ConfigureDialog } from "./configure-dialog";
import { positiveDecimal, useOutputKindLabel } from "./item-formula-section";

type OrderLike = {
  id: string;
  status: string;
  allowedActions: readonly string[];
  item: { id: string; name: string };
};

/**
 * A work order's configuration: the answers that froze its materials and
 * steps. Shows only when the order's item is configurable or the order was
 * configured; answering again works while the order is a draft.
 */
export function OrderConfigurationSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: OrderLike;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canReadConfigurator, canUpdateWorkOrders, isCheckingPermissions } =
    useWorkspacePermission();
  const reads = !isCheckingPermissions && canReadConfigurator();
  const family = useConfiguratorFamily(workspaceId, order.item.id, reads);
  const configuration = useOrderConfiguration(workspaceId, order.id, reads);
  const write = useEngineeringWrite(workspaceId, ["production"]);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!reads || family.isPending || configuration.isPending) return null;
  if (family.isError || configuration.isError) {
    // A family the person may not open is simply not shown.
    if (family.error instanceof HttpError && family.error.status < 500)
      return null;
    return (
      <RecordSection id={`${id}-title`} title={t("configurator:order.title")}>
        <LoadError
          onRetry={() => {
            void family.refetch();
            void configuration.refetch();
          }}
        />
      </RecordSection>
    );
  }
  const current = configuration.data;
  if (!family.data.configurable && !current) return null;
  const mayChange =
    order.status === "draft" &&
    order.allowedActions.includes("copy_method") &&
    canUpdateWorkOrders() &&
    family.data.configurable;

  const apply = (answers: Parameters<typeof configureOrder>[2]) => {
    setError(null);
    write.mutate(() => configureOrder(workspaceId, order.id, answers), {
      onSuccess: () => {
        setOpen(false);
        toast.success(t("configurator:order.applied"));
      },
      onError: (caught) =>
        setError(errorText(caught, t("configurator:errors.generic"))),
    });
  };

  return (
    <RecordSection
      id={`${id}-title`}
      title={t("configurator:order.title")}
      actions={
        mayChange && (
          <>
            {current && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setClearing(true)}
              >
                {t("configurator:order.clear")}
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setError(null);
                setOpen(true);
              }}
            >
              <SlidersHorizontal aria-hidden />
              {current
                ? t("configurator:order.change")
                : t("configurator:order.configure")}
            </Button>
          </>
        )
      }
    >
      {current ? (
        <div className="rounded-md border border-border bg-card px-3 py-2">
          <ConfigurationSummary configuration={current} />
        </div>
      ) : (
        <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
          {t("configurator:order.empty")}
        </p>
      )}
      {open && (
        <ConfigureDialog
          workspaceId={workspaceId}
          itemId={order.item.id}
          title={t("configurator:order.dialogTitle", { name: order.item.name })}
          description={t("configurator:order.dialogDescription")}
          current={current}
          open={open}
          onOpenChange={setOpen}
          onApply={apply}
          pending={write.isPending}
          error={error}
        />
      )}
      <ConfirmDelete
        name={order.item.name}
        title={t("configurator:order.clearTitle")}
        action={t("configurator:order.clear")}
        description={t("configurator:order.clearDescription")}
        open={clearing}
        onOpenChange={setClearing}
        pending={write.isPending}
        onConfirm={() =>
          write.mutate(() => clearOrderConfiguration(workspaceId, order.id), {
            onSuccess: () => setClearing(false),
            onError: (caught) =>
              toast.error(errorText(caught, t("configurator:errors.generic"))),
          })
        }
      />
    </RecordSection>
  );
}

/**
 * Co-products and by-products of a work order from a formula item: what
 * each batch gives besides the item, received into stock here.
 */
export function OrderByProductsSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: OrderLike;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useOutputKindLabel();
  const { canReadWorkOrders, canCompleteWorkOrders, isCheckingPermissions } =
    useWorkspacePermission();
  const reads = !isCheckingPermissions && canReadWorkOrders();
  const outputs = useOrderOutputs(workspaceId, order.id, reads);
  const [receiving, setReceiving] = useState<WorkOrderOutput | null>(null);
  const title = t("configurator:outputs.title");

  if (!reads) return null;
  if (outputs.isPending) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <RowsSkeleton rows={2} />
      </RecordSection>
    );
  }
  if (outputs.isError) {
    if (outputs.error instanceof HttpError && outputs.error.status < 500)
      return null;
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <LoadError onRetry={() => void outputs.refetch()} />
      </RecordSection>
    );
  }
  // Orders without co-products or by-products don't show the section at all.
  if (outputs.data.length === 0) return null;
  const mayReceive =
    canCompleteWorkOrders() &&
    ["released", "in_progress", "paused", "completed"].includes(order.status);

  return (
    <RecordSection id={`${id}-title`} title={title}>
      <SectionList>
        {outputs.data.map((output) => (
          <li
            key={output.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium tabular-nums">{output.number}</span>{" "}
              <span className="text-muted-foreground">{output.name}</span>
            </span>
            <Badge
              variant={output.kind === "co_product" ? "info" : "secondary"}
            >
              {kindLabel(output.kind)}
            </Badge>
            <span className="text-muted-foreground text-xs tabular-nums">
              {t("configurator:outputs.received", {
                received: output.receivedQuantity,
                expected: output.plannedQuantity,
                unit: output.unitCode,
              })}
            </span>
            {mayReceive && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setReceiving(output)}
              >
                <PackageCheck aria-hidden />
                {t("configurator:outputs.receive")}
              </Button>
            )}
          </li>
        ))}
      </SectionList>
      {receiving && (
        <ReceiveDialog
          workspaceId={workspaceId}
          orderId={order.id}
          output={receiving}
          onOpenChange={(open) => !open && setReceiving(null)}
        />
      )}
    </RecordSection>
  );
}

function ReceiveDialog({
  workspaceId,
  orderId,
  output,
  onOpenChange,
}: {
  workspaceId: string;
  orderId: string;
  output: WorkOrderOutput;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const write = useEngineeringWrite(workspaceId, ["production", "items"]);
  const preflight = usePreflight();
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const amount = positiveDecimal(quantity);
    if (!amount) {
      setError(t("configurator:outputs.quantityInvalid"));
      return;
    }
    setError(null);
    void preflight
      .run((acknowledgedWarnings) =>
        write.mutateAsync(
          () =>
            receiveOrderOutput(workspaceId, orderId, output.id, {
              quantity: amount,
              acknowledgedWarnings,
            }),
          {
            onSuccess: () => {
              onOpenChange(false);
              toast.success(t("configurator:outputs.receivedDone"));
            },
            onError: (caught) => {
              // The preflight dialog answers its own refusals.
              if (readPreflight(caught)) return;
              setError(errorText(caught, t("configurator:errors.generic")));
            },
          },
        ),
      )
      .catch(() => undefined);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("configurator:outputs.receiveTitle", { name: output.name })}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:outputs.receiveDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-quantity`}>
                {t("configurator:outputs.quantity", { unit: output.unitCode })}
              </Label>
              <Input
                id={`${id}-quantity`}
                inputMode="decimal"
                required
                placeholder={output.expectedQuantity}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("configurator:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={write.isPending || preflight.pending}
            >
              {t("configurator:outputs.receive")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <PreflightDialog {...preflight.dialogProps} />
    </Dialog>
  );
}
