import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { BinPicker, SitePicker } from "@/components/inventory/pickers";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { MemberPicker } from "@/components/people/person-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { SettingsGroup, SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ReturnLimit, ServiceVan } from "@/fetchers/service/field";
import { useFieldSettingsMutations } from "@/hooks/mutations/service/use-contract-mutations";
import {
  useReturnLimits,
  useVans,
} from "@/hooks/queries/service/use-contracts";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { ServiceItemPicker } from "./service-item-picker";

const ROW =
  "flex min-h-12 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2";

/** Settings → Service: each technician's van, where finished jobs take parts from. */
export function VansSection({
  workspaceId,
  inventoryOn,
}: {
  workspaceId: string;
  inventoryOn: boolean;
}) {
  const { t } = useTranslation();
  const vans = useVans(workspaceId, inventoryOn);
  const mutations = useFieldSettingsMutations(workspaceId);
  const [editing, setEditing] = useState<ServiceVan | "new" | null>(null);
  const [removing, setRemoving] = useState<ServiceVan | null>(null);
  const rows = vans.data?.vans ?? [];

  return (
    <SettingsSection
      title={t("service:settings.vans.title")}
      description={t("service:settings.vans.description")}
      actions={
        inventoryOn && (
          <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            {t("service:settings.vans.add")}
          </Button>
        )
      }
    >
      {!inventoryOn ? (
        <SectionEmpty>{t("service:settings.vans.inventoryOff")}</SectionEmpty>
      ) : vans.isPending ? (
        <RowsSkeleton rows={2} />
      ) : vans.isError ? (
        <LoadError onRetry={() => void vans.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("service:settings.vans.empty")}</SectionEmpty>
      ) : (
        <SettingsGroup>
          {rows.map((van) => (
            <div key={van.user.id} className={ROW}>
              <div className="min-w-0">
                <p className="break-words text-sm">{van.user.name}</p>
                <p className="break-words text-muted-foreground text-xs">
                  {van.bin
                    ? `${van.site.name} · ${van.bin.name}`
                    : van.site.name}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("service:settings.vans.editFor", {
                    name: van.user.name,
                  })}
                  onClick={() => setEditing(van)}
                >
                  <Pencil aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("service:settings.vans.removeFor", {
                    name: van.user.name,
                  })}
                  onClick={() => setRemoving(van)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            </div>
          ))}
        </SettingsGroup>
      )}
      <VanDialog
        workspaceId={workspaceId}
        van={editing === "new" ? null : editing}
        taken={rows.map((van) => van.user.id)}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <ConfirmDelete
        name={removing?.user.name ?? ""}
        title={t("service:settings.vans.removeTitle")}
        action={t("service:settings.vans.remove")}
        description={t("service:settings.vans.removeDescription")}
        pending={mutations.removeVan.isPending}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        onConfirm={() =>
          removing &&
          mutations.removeVan.mutate(removing.user.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("service:settings.saveError"))),
          })
        }
      />
    </SettingsSection>
  );
}

function VanDialog({
  workspaceId,
  van,
  taken,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  van: ServiceVan | null;
  taken: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const mutations = useFieldSettingsMutations(workspaceId);
  const [userId, setUserId] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setUserId(van?.user.id ?? null);
    setSiteId(van?.site.id ?? null);
    setBinId(van?.bin?.id ?? null);
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        van
          ? t("service:settings.vans.editTitle")
          : t("service:settings.vans.addTitle")
      }
      description={t("service:settings.vans.dialogDescription")}
      submitLabel={t("service:settings.vans.save")}
      submitDisabled={!userId || !siteId}
      pending={mutations.setVan.isPending}
      error={error}
      onSubmit={() =>
        userId &&
        siteId &&
        mutations.setVan.mutate(
          { userId, input: { siteId, binId } },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) =>
              setError(errorText(caught, t("service:settings.saveError"))),
          },
        )
      }
    >
      <FormField id={`${base}-user`} label={t("service:settings.vans.person")}>
        <MemberPicker
          id={`${base}-user`}
          workspaceId={workspaceId}
          value={userId}
          disabled={Boolean(van)}
          excludeIds={van ? [] : taken}
          onChange={setUserId}
        />
      </FormField>
      <FormField id={`${base}-site`} label={t("service:settings.vans.site")}>
        <SitePicker
          id={`${base}-site`}
          workspaceId={workspaceId}
          value={siteId}
          onChange={(next) => {
            setSiteId(next);
            setBinId(null);
          }}
        />
      </FormField>
      <FormField id={`${base}-bin`} label={t("service:settings.vans.bin")}>
        <BinPicker
          id={`${base}-bin`}
          workspaceId={workspaceId}
          siteId={siteId}
          value={binId}
          noneLabel={t("service:settings.vans.anyBin")}
          onChange={(next) => setBinId(next)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Settings → Service: how late and how much a customer may send back. */
export function ReturnLimitsSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const limits = useReturnLimits(workspaceId);
  const mutations = useFieldSettingsMutations(workspaceId);
  const [editing, setEditing] = useState<ReturnLimit | "new" | null>(null);
  const [removing, setRemoving] = useState<ReturnLimit | null>(null);
  const rows = limits.data?.limits ?? [];
  const describe = (limit: ReturnLimit) =>
    [
      limit.days !== null &&
        t("service:settings.limits.withinDays", { count: limit.days }),
      limit.maxQuantity !== null &&
        t("service:settings.limits.atMost", { quantity: limit.maxQuantity }),
    ]
      .filter(Boolean)
      .join(" · ");
  const scope = (limit: ReturnLimit) =>
    [limit.customer?.name, limit.item?.name].filter(Boolean).join(" · ") ||
    t("service:settings.limits.everyone");

  return (
    <SettingsSection
      title={t("service:settings.limits.title")}
      description={t("service:settings.limits.description")}
      actions={
        <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          {t("service:settings.limits.add")}
        </Button>
      }
    >
      {limits.isPending ? (
        <RowsSkeleton rows={2} />
      ) : limits.isError ? (
        <LoadError onRetry={() => void limits.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("service:settings.limits.empty")}</SectionEmpty>
      ) : (
        <SettingsGroup>
          {rows.map((limit) => (
            <div key={limit.id} className={ROW}>
              <div className="min-w-0">
                <p className="break-words text-sm">{scope(limit)}</p>
                <p className="break-words text-muted-foreground text-xs">
                  {describe(limit)}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("service:settings.limits.editFor", {
                    name: scope(limit),
                  })}
                  onClick={() => setEditing(limit)}
                >
                  <Pencil aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("service:settings.limits.removeFor", {
                    name: scope(limit),
                  })}
                  onClick={() => setRemoving(limit)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            </div>
          ))}
        </SettingsGroup>
      )}
      <LimitDialog
        workspaceId={workspaceId}
        limit={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <ConfirmDelete
        name={removing ? scope(removing) : ""}
        description={t("service:settings.limits.removeDescription")}
        pending={mutations.removeLimit.isPending}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        onConfirm={() =>
          removing &&
          mutations.removeLimit.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("service:settings.saveError"))),
          })
        }
      />
    </SettingsSection>
  );
}

const DAYS = /^\d{1,4}$/;
const QUANTITY = /^\d{1,12}(\.\d{1,4})?$/;

function LimitDialog({
  workspaceId,
  limit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  limit: ReturnLimit | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const mutations = useFieldSettingsMutations(workspaceId);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [days, setDays] = useState("");
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setCustomerId(limit?.customer?.id ?? null);
    setItemId(limit?.item?.id ?? null);
    setDays(
      limit?.days !== null && limit?.days !== undefined
        ? String(limit.days)
        : "",
    );
    setQuantity(limit?.maxQuantity ?? "");
    setError(null);
  }, [open]);
  const dayText = days.trim();
  const quantityText = typedDecimal(quantity);
  const valid =
    (dayText !== "" || quantityText !== "") &&
    (dayText === "" || (DAYS.test(dayText) && Number(dayText) <= 3650)) &&
    (quantityText === "" || QUANTITY.test(quantityText));
  const pending =
    mutations.createLimit.isPending || mutations.updateLimit.isPending;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        limit
          ? t("service:settings.limits.editTitle")
          : t("service:settings.limits.addTitle")
      }
      description={t("service:settings.limits.dialogDescription")}
      submitLabel={t("service:settings.limits.save")}
      submitDisabled={!valid}
      pending={pending}
      error={error}
      onSubmit={() => {
        const input = {
          customerId,
          itemId,
          days: dayText ? Number(dayText) : null,
          maxQuantity: quantityText || null,
        };
        const done = {
          onSuccess: () => onOpenChange(false),
          onError: (caught: unknown) =>
            setError(errorText(caught, t("service:settings.saveError"))),
        };
        if (limit)
          mutations.updateLimit.mutate({ limitId: limit.id, input }, done);
        else mutations.createLimit.mutate(input, done);
      }}
    >
      <FormField
        id={`${base}-customer`}
        label={t("service:settings.limits.customer")}
      >
        <CustomerPicker
          id={`${base}-customer`}
          workspaceId={workspaceId}
          value={customerId}
          noneLabel={t("service:settings.limits.anyCustomer")}
          onChange={(next) => setCustomerId(next)}
        />
      </FormField>
      <FormField id={`${base}-item`} label={t("service:settings.limits.item")}>
        <ServiceItemPicker
          id={`${base}-item`}
          workspaceId={workspaceId}
          value={itemId}
          noneLabel={t("service:settings.limits.anyItem")}
          onChange={(next) => setItemId(next)}
        />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id={`${base}-days`}
          label={t("service:settings.limits.days")}
        >
          <Input
            id={`${base}-days`}
            inputMode="numeric"
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${base}-quantity`}
          label={t("service:settings.limits.quantity")}
        >
          <Input
            id={`${base}-quantity`}
            inputMode="decimal"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}
