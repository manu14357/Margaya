import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { SitePicker } from "@/components/inventory/pickers";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Input } from "@/components/ui/input";
import type { CreatedOrder } from "@/fetchers/purchasing/orders";
import { useCreateOrder } from "@/hooks/mutations/purchasing/use-order-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSites } from "@/hooks/queries/site/use-sites";
import { toast } from "@/lib/toast";
import { useOrderError } from "./order-ui";
import { FormDialog } from "./quote-forms";
import { SupplierPicker } from "./supplier-picker";
import { FormField } from "./supplier-ui";

/**
 * Starts a draft: the supplier and where it goes. The supplier's terms and
 * currency come along; lines follow on the order's page.
 */
export function OrderCreateDialog({
  workspaceId,
  supplierId: initialSupplier,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  supplierId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (order: CreatedOrder) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useOrderError();
  const create = useCreateOrder(workspaceId);
  const sites = useSites(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [requiredDate, setRequiredDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A second press answers with the same draft; a changed form makes its own.
  const submission = useSubmissionKey();

  useEffect(() => {
    if (!open) return;
    submission.settle();
    setSupplierId(initialSupplier ?? null);
    setSiteId(null);
    setProjectId(null);
    setRequiredDate("");
    setError(null);
  }, [open, initialSupplier, submission]);

  // With one site there is nothing to choose.
  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const onlySite = live.length === 1 ? live[0] : null;

  const submit = () => {
    if (!supplierId) return;
    setError(null);
    const what = {
      supplierId,
      shipToSiteId: siteId ?? onlySite?.id ?? null,
      projectId,
      requiredDate: requiredDate || null,
    };
    create.mutate(
      {
        ...what,
        lines: [],
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      },
      {
        onSuccess: (order) => {
          toast.success(
            t("purchasing:orders.toast.created", { number: order.number }),
          );
          onOpenChange(false);
          onCreated(order);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:orders.create.title")}
      description={t("purchasing:orders.create.description")}
      submitLabel={t("purchasing:orders.create.submit")}
      submitDisabled={!supplierId}
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-supplier`}
        label={t("purchasing:orders.fields.supplier")}
      >
        <SupplierPicker
          id={`${baseId}-supplier`}
          workspaceId={workspaceId}
          value={supplierId}
          onChange={setSupplierId}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-required`}
          label={t("purchasing:orders.fields.requiredDate")}
        >
          <Input
            id={`${baseId}-required`}
            type="date"
            value={requiredDate}
            onChange={(event) => setRequiredDate(event.target.value)}
          />
        </FormField>
        {live.length > 0 && (
          <FormField
            id={`${baseId}-site`}
            label={t("purchasing:orders.fields.shipTo")}
          >
            <SitePicker
              id={`${baseId}-site`}
              workspaceId={workspaceId}
              value={siteId ?? onlySite?.id ?? null}
              onChange={setSiteId}
              noneLabel={t("purchasing:orders.form.noSite")}
            />
          </FormField>
        )}
      </div>
      {(projects?.length ?? 0) > 0 && (
        <FormField
          id={`${baseId}-project`}
          label={t("purchasing:orders.fields.project")}
          hint={t("purchasing:orders.form.projectHint")}
        >
          <OptionSelect
            id={`${baseId}-project`}
            value={projectId}
            onChange={setProjectId}
            noneLabel={t("purchasing:orders.form.noProject")}
            options={(projects ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
