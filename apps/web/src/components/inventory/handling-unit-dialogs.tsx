import { Link } from "@tanstack/react-router";
import { Package, Plus, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { LotPicker } from "@/components/lots/lot-fields";
import {
  ListRowLink,
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  HandlingUnit,
  HandlingUnitSummary,
} from "@/fetchers/inventory/handling-units";
import type { StockItemOption } from "@/fetchers/inventory/stock";
import {
  useHandlingUnitActions,
  useHandlingUnits,
  useUnitsForShipment,
} from "@/hooks/queries/inventory/use-handling-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import { useFormSite } from "./document-fields";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
  StockItemPicker,
} from "./pickers";
import { isQuantity } from "./quantity";
import { useStockPosting } from "./use-stock-posting";

// The dialogs of handling units (start, pack, move, put inside another) and
// the units listed on a shipment. Writes go through useHandlingUnitActions;
// a move posts a transfer, so it runs through useStockPosting.

const KINDS = ["box", "pallet", "other"] as const;
type Kind = (typeof KINDS)[number];

export function useUnitKindLabels(): Record<Kind, string> {
  const { t } = useTranslation();
  return {
    box: t("inventory:units.kinds.box"),
    pallet: t("inventory:units.kinds.pallet"),
    other: t("inventory:units.kinds.other"),
  };
}

const UNIT_DOT: Record<HandlingUnitSummary["status"], string> = {
  open: "bg-(--status-started)",
  closed: "bg-(--status-unstarted)",
  shipped: "bg-(--status-completed)",
};

export function UnitStatusBadge({
  status,
}: {
  status: HandlingUnitSummary["status"];
}) {
  const { t } = useTranslation();
  const labels: Record<HandlingUnitSummary["status"], string> = {
    open: t("inventory:units.status.open"),
    closed: t("inventory:units.status.closed"),
    shipped: t("inventory:units.status.shipped"),
  };
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", UNIT_DOT[status])}
      />
      {labels[status]}
    </Badge>
  );
}

/** "Box · A-01-02 · 3 lines · 2 units inside". */
export function UnitMeta({ unit }: { unit: HandlingUnitSummary }) {
  const { t } = useTranslation();
  const kinds = useUnitKindLabels();
  return (
    <MetaLine
      parts={[
        kinds[unit.kind],
        unit.binCode ?? unit.siteName,
        unit.lineCount > 0 &&
          t("inventory:units.lineCount", { count: unit.lineCount }),
        unit.childCount > 0 &&
          t("inventory:units.childCount", { count: unit.childCount }),
        unit.parentNumber &&
          t("inventory:units.insideOf", { number: unit.parentNumber }),
      ]}
    />
  );
}

export function UnitRow({
  workspaceId,
  unit,
  action,
}: {
  workspaceId: string;
  unit: HandlingUnitSummary;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <ListRowLink
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/inventory/units/$unitId"
              params={{ workspaceId, unitId: unit.id }}
            />
          }
          title={<span className="font-mono text-xs">{unit.number}</span>}
          meta={
            <>
              <UnitMeta unit={unit} />
              <UnitStatusBadge status={unit.status} />
            </>
          }
        />
      </div>
      {action}
    </li>
  );
}

const failed = (caught: unknown, fallback: string) =>
  inventoryErrorText(caught, fallback);

/** Starts a box or pallet at a bin, or inside an open outer unit. */
export function CreateUnitDialog({
  workspaceId,
  open,
  onOpenChange,
  parent,
  defaults,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Packs the new unit inside this one, at its bin. */
  parent?: HandlingUnit | null;
  defaults?: { siteId?: string; binId?: string };
  onCreated?: (unit: HandlingUnit) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const kinds = useUnitKindLabels();
  const { create } = useHandlingUnitActions(workspaceId);
  const [kind, setKind] = useState<Kind>("box");
  const [chosenSite, setSiteId] = useState<string | null>(null);
  const { siteId } = useFormSite(workspaceId, chosenSite);
  const [binId, setBinId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (!open) return;
    setKind(parent ? "box" : "pallet");
    setSiteId(defaults?.siteId ?? null);
    setBinId(defaults?.binId ?? null);
    setNote("");
    setError(null);
  }, [open]);
  const ready = parent ? true : Boolean(siteId && binId);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        parent
          ? t("inventory:units.create.insideTitle", { number: parent.number })
          : t("inventory:units.create.title")
      }
      description={t("inventory:units.create.description")}
      submitLabel={t("inventory:units.create.submit")}
      submitDisabled={!ready}
      pending={create.isPending}
      error={error}
      onSubmit={() =>
        create.mutate(
          {
            kind,
            note: note.trim() || null,
            ...(parent ? { parentId: parent.id } : { siteId, binId }),
          },
          {
            onSuccess: (unit) => {
              toast.success(
                t("inventory:units.create.done", { number: unit.number }),
              );
              onOpenChange(false);
              onCreated?.(unit);
            },
            onError: (caught) =>
              setError(failed(caught, t("inventory:units.failed"))),
          },
        )
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-kind`}>{t("inventory:units.kind")}</Label>
          <OptionSelect
            id={`${base}-kind`}
            value={kind}
            options={KINDS.map((value) => ({ value, label: kinds[value] }))}
            onChange={(next) => next && setKind(next as Kind)}
          />
        </div>
        {!parent && (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor={`${base}-site`}>
                {t("inventory:units.site")}
              </Label>
              <SitePicker
                id={`${base}-site`}
                workspaceId={workspaceId}
                value={siteId}
                onChange={(next) => {
                  setSiteId(next);
                  setBinId(null);
                }}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${base}-bin`}>{t("inventory:units.bin")}</Label>
              <BinPicker
                id={`${base}-bin`}
                workspaceId={workspaceId}
                siteId={siteId}
                value={binId}
                onChange={(next) => setBinId(next)}
              />
            </div>
          </>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-note`}>{t("inventory:units.note")}</Label>
          <Textarea
            id={`${base}-note`}
            rows={2}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>
    </FormDialog>
  );
}

/** Packs stock that is at the unit's bin; nothing moves. */
export function PackDialog({
  workspaceId,
  unit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  unit: HandlingUnit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { pack } = useHandlingUnitActions(workspaceId);
  const [item, setItem] = useState<StockItemOption | null>(null);
  const [lotId, setLotId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setItem(null);
    setLotId(null);
    setQuantity("");
    setError(null);
  }, [open]);
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  const ready =
    Boolean(item) && isQuantity(quantity) && (!tracked || Boolean(lotId));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:units.pack.title", { number: unit.number })}
      description={t("inventory:units.pack.description", {
        bin: unit.binCode ?? unit.siteName,
      })}
      submitLabel={t("inventory:units.pack.submit")}
      submitDisabled={!ready}
      pending={pack.isPending}
      error={error}
      onSubmit={() =>
        item &&
        pack.mutate(
          { unitId: unit.id, itemId: item.id, lotId, quantity },
          {
            onSuccess: () => {
              toast.success(t("inventory:units.pack.done"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(failed(caught, t("inventory:units.failed"))),
          },
        )
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-item`}>{t("inventory:units.item")}</Label>
          <StockItemPicker
            id={`${base}-item`}
            workspaceId={workspaceId}
            siteId={unit.siteId}
            value={item?.id ?? null}
            onChange={(_, next) => {
              setItem(next);
              setLotId(null);
            }}
          />
        </div>
        {item && tracked && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${base}-lot`}>{t("inventory:units.lot")}</Label>
            <LotPicker
              id={`${base}-lot`}
              workspaceId={workspaceId}
              itemId={item.id}
              siteId={unit.siteId}
              binId={unit.binId}
              inStock
              serial={item.tracking === "serial"}
              value={lotId}
              onChange={(next) => setLotId(next)}
            />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-quantity`}>
            {t("inventory:units.quantity")}
          </Label>
          <QuantityInput
            id={`${base}-quantity`}
            value={quantity}
            onChange={setQuantity}
            unitCode={item?.unit.code}
          />
        </div>
      </div>
    </FormDialog>
  );
}

/** Moves an outer unit and everything in it to another bin of its site. */
export function MoveUnitDialog({
  workspaceId,
  unit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  unit: HandlingUnit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { move } = useHandlingUnitActions(workspaceId);
  const posting = useStockPosting(workspaceId);
  const [binId, setBinId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setBinId(null);
    setError(null);
  }, [open]);
  const submit = async () => {
    if (!binId) return;
    setError(null);
    await posting.run(
      async (acknowledgedWarnings) => {
        const moved = await move.mutateAsync({
          unitId: unit.id,
          toBinId: binId,
          acknowledgedWarnings,
        });
        toast.success(
          moved.number
            ? t("inventory:units.move.doneWith", { number: moved.number })
            : t("inventory:units.move.done"),
        );
      },
      { onDone: () => onOpenChange(false), onError: setError },
    );
  };
  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("inventory:units.move.title", { number: unit.number })}
        description={t("inventory:units.move.description")}
        submitLabel={t("inventory:units.move.submit")}
        submitDisabled={!binId || binId === unit.binId}
        pending={posting.pending || move.isPending}
        error={error}
        onSubmit={() => void submit()}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${base}-bin`}>{t("inventory:units.toBin")}</Label>
          <BinPicker
            id={`${base}-bin`}
            workspaceId={workspaceId}
            siteId={unit.siteId}
            value={binId}
            onChange={(next) => setBinId(next)}
          />
        </div>
      </FormDialog>
      {posting.dialog}
    </>
  );
}

/** The button under a list of units that has another page. */
function MoreUnits({
  query,
}: {
  query: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
  };
}) {
  const { t } = useTranslation();
  if (!query.hasNextPage) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="self-start justify-self-start"
      loading={query.isFetchingNextPage}
      onClick={() => void query.fetchNextPage()}
    >
      {t("inventory:stock.more")}
    </Button>
  );
}

/** Puts a unit inside an open unit at the same bin. */
export function NestDialog({
  workspaceId,
  unit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  unit: HandlingUnit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { nest } = useHandlingUnitActions(workspaceId);
  const candidates = useHandlingUnits(
    workspaceId,
    { outerFor: unit.id },
    { enabled: open },
  );
  const [parentId, setParentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setParentId(null);
    setError(null);
  }, [open]);
  const options = (
    candidates.data?.pages.flatMap((page) => page.units) ?? []
  ).map((row) => ({ value: row.id, label: row.number }));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory:units.nest.title", { number: unit.number })}
      description={t("inventory:units.nest.description")}
      submitLabel={t("inventory:units.nest.submit")}
      submitDisabled={!parentId}
      pending={nest.isPending}
      error={error}
      onSubmit={() =>
        nest.mutate(
          { unitId: unit.id, parentId },
          {
            onSuccess: () => {
              toast.success(t("inventory:units.nest.done"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(failed(caught, t("inventory:units.failed"))),
          },
        )
      }
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${base}-parent`}>
          {t("inventory:units.nest.outer")}
        </Label>
        {candidates.isPending ? (
          <Skeleton className="h-9 w-full" />
        ) : candidates.isError ? (
          <LoadError onRetry={() => void candidates.refetch()} />
        ) : options.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("inventory:units.nest.none")}
          </p>
        ) : (
          <>
            <OptionSelect
              id={`${base}-parent`}
              value={parentId}
              options={options}
              onChange={(next) => setParentId(next)}
            />
            <MoreUnits query={candidates} />
          </>
        )}
      </div>
    </FormDialog>
  );
}

/**
 * The units on a shipment. While the shipment is not out, people who move
 * stock add closed units of its site or take them off.
 */
export function ShipmentUnits({
  workspaceId,
  documentId,
  siteId,
  status,
}: {
  workspaceId: string;
  documentId: string;
  siteId: string | null;
  status: string;
}) {
  const { t } = useTranslation();
  const { canMoveStock } = useWorkspacePermission();
  const open = status !== "posted" && status !== "voided";
  const mayEdit = canMoveStock() && status !== "voided";
  const [adding, setAdding] = useState(false);
  const units = useHandlingUnits(workspaceId, {
    documentId,
    topLevel: "true",
  });
  const ready = useUnitsForShipment(workspaceId, siteId, adding);
  const { shipment } = useHandlingUnitActions(workspaceId);
  const rows = units.data?.pages.flatMap((page) => page.units) ?? [];
  const free = ready.data?.pages.flatMap((page) => page.units) ?? [];
  const put = (unitId: string, next: string | null) =>
    shipment.mutate(
      { unitId, documentId: next },
      {
        onError: (caught) =>
          toast.error(failed(caught, t("inventory:units.failed"))),
      },
    );
  // A shipment without units stays as it was: one quiet button at most.
  if (rows.length === 0 && !adding && !units.isError) {
    if (units.isPending || !mayEdit || !open || !siteId) return null;
    return (
      <div>
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          <Package aria-hidden />
          {t("inventory:units.addToShipment")}
        </Button>
      </div>
    );
  }
  return (
    <RecordSection
      id="shipment-units"
      title={t("inventory:units.onShipment")}
      actions={
        mayEdit &&
        siteId && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setAdding((value) => !value)}
          >
            <Plus aria-hidden />
            {t("inventory:units.addToShipment")}
          </Button>
        )
      }
    >
      {units.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : units.isError ? (
        <LoadError onRetry={() => void units.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("inventory:units.noneOnShipment")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((unit) => (
            <UnitRow
              key={unit.id}
              workspaceId={workspaceId}
              unit={unit}
              action={
                mayEdit &&
                open && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("inventory:units.takeOff", {
                      number: unit.number,
                    })}
                    onClick={() => put(unit.id, null)}
                  >
                    <X aria-hidden />
                  </Button>
                )
              }
            />
          ))}
        </SectionList>
      )}
      <MoreUnits query={units} />
      {adding && (
        <div className="flex flex-col gap-2 rounded-md border border-border border-dashed p-2">
          {ready.isPending ? (
            <Skeleton className="h-9 w-full" />
          ) : ready.isError ? (
            <LoadError onRetry={() => void ready.refetch()} />
          ) : free.length === 0 ? (
            <p className="px-1 text-muted-foreground text-sm">
              {t("inventory:units.noneReady")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {free.map((unit) => (
                <li key={unit.id} className="flex items-center gap-2 px-1">
                  <Package
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-sm">
                    {unit.number}
                  </span>
                  <span className="hidden min-w-0 truncate text-muted-foreground text-xs sm:block">
                    <UnitMeta unit={unit} />
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    loading={
                      shipment.isPending &&
                      shipment.variables?.unitId === unit.id
                    }
                    onClick={() => put(unit.id, documentId)}
                  >
                    {t("inventory:units.add")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <MoreUnits query={ready} />
        </div>
      )}
    </RecordSection>
  );
}
