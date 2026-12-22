import { Camera } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CameraScanDialog } from "@/components/inventory/camera-scan-dialog";
import {
  BinPicker,
  QuantityInput,
  stockItemCode,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  KnownLotsField,
  knownLotInputs,
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  findFloorParts,
  type ServiceFloorPart,
  type ServiceJob,
  type ServiceJobLine,
} from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { useWedgeScan } from "@/hooks/use-wedge-scan";
import { canScanWithCamera } from "@/lib/scan/camera";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { type PartItem, PartPicker, useJobCall, useJobError } from "./job-ui";

type DialogProps = {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const isTracked = (tracking: string | undefined) =>
  tracking === "batch" || tracking === "serial";

/**
 * The part a scanned code names: the one whose number (or number and
 * revision) is the code, else the only one found. Null when it isn't clear.
 */
export function pickScannedPart<T extends { number: string; revision: string }>(
  items: readonly T[],
  code: string,
): T | null {
  const wanted = code.trim().toLowerCase();
  const exact = items.filter(
    (item) =>
      item.number.toLowerCase() === wanted ||
      stockItemCode(item).toLowerCase() === wanted,
  );
  if (exact.length === 1) return exact[0] ?? null;
  return items.length === 1 ? (items[0] ?? null) : null;
}

/**
 * A scanner anywhere in the dialog, or the camera, picks the part: the code
 * is looked up the way the part field searches.
 */
function usePartScan(
  workspaceId: string,
  active: boolean,
  onPart: (item: ServiceFloorPart) => void,
) {
  const { t } = useTranslation();
  const [camera, setCamera] = useState(false);
  const [hasCamera] = useState(canScanWithCamera);
  const scanned = async (code: string) => {
    const value = code.trim();
    if (!value) return;
    try {
      const { items } = await findFloorParts(workspaceId, value);
      const found = pickScannedPart(items, value);
      if (found) onPart(found);
      else toast.error(t("service:jobs.parts.scanNoMatch", { code: value }));
    } catch {
      toast.error(t("service:jobs.parts.scanFailed"));
    }
  };
  useWedgeScan({
    active: active && !camera,
    onScan: (code) => void scanned(code),
  });
  return {
    button: hasCamera ? (
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0"
        aria-label={t("service:jobs.parts.scan")}
        title={t("service:jobs.parts.scan")}
        onClick={() => setCamera(true)}
      >
        <Camera aria-hidden />
      </Button>
    ) : null,
    dialog: (
      <CameraScanDialog
        open={camera}
        onOpenChange={setCamera}
        onCode={(code) => {
          setCamera(false);
          void scanned(code);
        }}
      />
    ),
  };
}

/**
 * A part or a charge that went into the job. A stocked part leaves stock at
 * once; one bought on the way is only written down.
 */
export function AddPartDialog({
  workspaceId,
  job,
  mutations,
  kind,
  open,
  onOpenChange,
}: DialogProps & { kind: "part" | "charge" }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const call = useJobCall();
  const onDevice = useSharedDeviceMode();
  const part = kind === "part";
  const [item, setItem] = useState<PartItem | null>(null);
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [stock, setStock] = useState(true);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const [lots, setLots] = useState<LotLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pick = (next: PartItem | null) => {
    setItem(next);
    setBinId(null);
    setLots([]);
  };
  const scan = usePartScan(workspaceId, open && part, pick);

  useEffect(() => {
    if (!open) return;
    setItem(null);
    setDescription("");
    setQuantity("1");
    setUnitPrice("");
    setStock(true);
    setSiteId(null);
    setBinId(null);
    setLots([]);
    setError(null);
  }, [open]);

  const only = job.sites.length === 1 ? (job.sites[0]?.id ?? null) : null;
  const site = siteId ?? only;
  const stocked = part && item?.fromStock === true;
  const taking = stocked && stock;
  const tracked = taking && isTracked(item?.tracking);
  const price = typedDecimal(unitPrice);
  const ready =
    (item !== null || Boolean(description.trim())) &&
    isQuantity(quantity) &&
    (!price || isQuantity(price, true)) &&
    (!taking || site !== null) &&
    (!tracked || lotsComplete(quantity, lots, "out"));

  const submit = () => {
    setError(null);
    const what = {
      kind,
      itemId: item?.id ?? null,
      description: orNull(description),
      quantity,
      ...(price ? { unitPrice: price } : {}),
      ...(stocked ? { fromStock: taking } : {}),
      ...(taking ? { siteId: site, binId } : {}),
      ...(tracked
        ? {
            lots: lotInputs(lots).flatMap((lot) =>
              "lotId" in lot
                ? [{ lotId: lot.lotId, quantity: lot.quantity }]
                : [],
            ),
          }
        : {}),
    };
    void call.run(
      what,
      async (extra) => {
        const saved = await mutations.addPart.mutateAsync({
          ...what,
          ...extra,
        });
        toast.success(
          !saved
            ? t("service:floor.queued")
            : part
              ? t("service:jobs.toast.partAdded")
              : t("service:jobs.toast.chargeAdded"),
        );
        onOpenChange(false);
      },
      setError,
    );
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          part
            ? t("service:jobs.parts.addTitle")
            : t("service:jobs.parts.chargeTitle")
        }
        description={
          part
            ? t("service:jobs.parts.addDescription")
            : t("service:jobs.parts.chargeDescription")
        }
        submitLabel={
          taking ? t("service:jobs.parts.take") : t("service:jobs.parts.add")
        }
        submitDisabled={!ready}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        {part && (
          <FormField
            id={id("item")}
            label={t("service:jobs.lines.item")}
            hint={t("service:jobs.parts.itemHint")}
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <PartPicker
                  id={id("item")}
                  workspaceId={workspaceId}
                  value={item}
                  noneLabel={t("service:jobs.lines.noItem")}
                  onChange={pick}
                />
              </div>
              {scan.button}
            </div>
          </FormField>
        )}
        {!item && (
          <FormField
            id={id("description")}
            label={t("service:jobs.lines.description")}
          >
            <Input
              id={id("description")}
              maxLength={500}
              autoComplete="off"
              value={description}
              placeholder={
                part ? undefined : t("service:jobs.parts.chargePlaceholder")
              }
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("quantity")}
            label={t("service:jobs.lines.quantity")}
          >
            <QuantityInput
              id={id("quantity")}
              value={quantity}
              unitCode={item?.unit}
              decimals={item?.decimals}
              onChange={setQuantity}
            />
          </FormField>
          {job.pricesShown && (
            <FormField
              id={id("price")}
              label={t("service:jobs.lines.unitPrice")}
            >
              <PriceInput
                id={id("price")}
                value={unitPrice}
                currency={job.currency}
                placeholder={
                  item ? t("service:jobs.lines.usualPrice") : undefined
                }
                onChange={setUnitPrice}
              />
            </FormField>
          )}
        </div>
        {stocked && (
          <div className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
            <Switch
              id={id("stock")}
              checked={stock}
              onCheckedChange={(checked) => setStock(Boolean(checked))}
            />
            <Label htmlFor={id("stock")} className="font-normal">
              {t("service:jobs.parts.fromStock")}
            </Label>
          </div>
        )}
        {taking && (
          <div className="grid gap-4 sm:grid-cols-2">
            {job.sites.length !== 1 && (
              <FormField id={id("site")} label={t("service:jobs.parts.site")}>
                <OptionSelect
                  id={id("site")}
                  value={site}
                  options={job.sites.map((one) => ({
                    value: one.id,
                    label: one.name,
                  }))}
                  onChange={(next) => {
                    setSiteId(next);
                    setBinId(null);
                    setLots([]);
                  }}
                />
              </FormField>
            )}
            {/* Bins are not listed on a shared device; the API takes from the bins that hold it. */}
            {!onDevice && (
              <FormField id={id("bin")} label={t("service:jobs.parts.bin")}>
                <BinPicker
                  id={id("bin")}
                  workspaceId={workspaceId}
                  siteId={site}
                  itemId={item?.id}
                  unitCode={item?.unit}
                  noneLabel={t("service:jobs.parts.anyBin")}
                  value={binId}
                  onChange={(next) => {
                    setBinId(next);
                    setLots([]);
                  }}
                />
              </FormField>
            )}
          </div>
        )}
        {tracked && item && isQuantity(quantity) && (
          <LotLinesField
            workspaceId={workspaceId}
            itemId={item.id}
            siteId={site}
            binId={binId}
            direction="out"
            quantity={quantity}
            value={lots}
            onChange={setLots}
          />
        )}
      </FormDialog>
      {part && scan.dialog}
      {call.dialog}
    </>
  );
}

/** Takes some or all of a line back; from stock, it goes back there. */
export function ReturnPartDialog({
  job,
  line,
  mutations,
  open,
  onOpenChange,
}: Omit<DialogProps, "workspaceId"> & { line: ServiceJobLine }) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const call = useJobCall();
  const [quantity, setQuantity] = useState(line.quantity);
  const [lots, setLots] = useState<LotLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setQuantity(line.quantity);
    setLots([]);
    setError(null);
  }, [open]);

  const held = line.lots.map((lot) => ({
    lotId: lot.id,
    number: lot.number,
    left: lot.quantity,
  }));
  const known = knownLotInputs(held, quantity, lots);
  const ready =
    isQuantity(quantity) &&
    Number(quantity) <= Number(line.quantity) &&
    (held.length === 0 || known.ready);

  const submit = () => {
    setError(null);
    const [only, ...others] = held;
    const named =
      known.lots ??
      (only && others.length === 0
        ? [{ lotId: only.lotId, quantity }]
        : undefined);
    const what = { quantity, ...(named ? { lots: named } : {}) };
    void call.run(
      [line.id, what],
      async (extra) => {
        await mutations.returnPart.mutateAsync({
          lineId: line.id,
          input: { ...what, ...extra },
        });
        toast.success(
          line.fromStock
            ? t("service:jobs.toast.partReturned")
            : t("service:jobs.toast.partRemoved"),
        );
        onOpenChange(false);
      },
      setError,
    );
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          line.fromStock
            ? t("service:jobs.parts.returnTitle")
            : t("service:jobs.parts.removeTitle")
        }
        description={
          line.fromStock
            ? t("service:jobs.parts.returnDescription", {
                name: line.description,
                number: job.number,
              })
            : t("service:jobs.parts.removeDescription", {
                name: line.description,
                number: job.number,
              })
        }
        submitLabel={
          line.fromStock
            ? t("service:jobs.parts.return")
            : t("service:jobs.parts.remove")
        }
        submitDisabled={!ready}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={id}
          label={t("service:jobs.lines.quantity")}
          hint={t("service:jobs.parts.onJob", {
            quantity: format(line.quantity, line.item?.unit),
          })}
        >
          <QuantityInput
            id={id}
            value={quantity}
            unitCode={line.item?.unit}
            decimals={line.item?.decimals}
            onChange={setQuantity}
          />
        </FormField>
        {held.length > 0 && line.item && (
          <KnownLotsField
            lots={held}
            unit={{ code: line.item.unit, decimals: line.item.decimals }}
            serial={line.item.tracking === "serial"}
            quantity={quantity}
            value={lots}
            onChange={setLots}
          />
        )}
      </FormDialog>
      {call.dialog}
    </>
  );
}

/** The words and the price of a line; how much of it stays as it is. */
export function EditPartDialog({
  job,
  line,
  mutations,
  open,
  onOpenChange,
}: Omit<DialogProps, "workspaceId"> & { line: ServiceJobLine }) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useJobError();
  const { updatePart } = mutations;
  const [description, setDescription] = useState(line.description);
  const [unitPrice, setUnitPrice] = useState(trimZeros(line.unitPrice));
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setDescription(line.description);
    setUnitPrice(trimZeros(line.unitPrice));
    setError(null);
  }, [open]);
  const price = typedDecimal(unitPrice) || "0";
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.parts.editTitle")}
      submitLabel={t("service:jobs.edit.submit")}
      submitDisabled={!description.trim() || !isQuantity(price, true)}
      pending={updatePart.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        updatePart.mutate(
          {
            lineId: line.id,
            input: {
              description: description.trim(),
              ...(job.pricesShown ? { unitPrice: price } : {}),
            },
          },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-description`}
        label={t("service:jobs.lines.description")}
      >
        <Input
          id={`${id}-description`}
          maxLength={500}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
      {job.pricesShown && (
        <FormField id={`${id}-price`} label={t("service:jobs.lines.unitPrice")}>
          <PriceInput
            id={`${id}-price`}
            value={unitPrice}
            currency={job.currency}
            placeholder="0"
            onChange={setUnitPrice}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

export type EstimateLineDraft = {
  id?: string;
  kind: ServiceJobLine["kind"];
  itemId?: string | null;
  description?: string;
  quantity: string;
  unitPrice?: string;
};

/** The lines as the API takes them back; a hidden price is left out. */
export const estimateInput = (
  lines: readonly ServiceJobLine[],
): EstimateLineDraft[] =>
  lines.map((line) => ({
    id: line.id,
    kind: line.kind,
    itemId: line.item?.id ?? null,
    description: line.description,
    quantity: line.quantity,
    ...(line.unitPrice === null ? {} : { unitPrice: line.unitPrice }),
  }));

/** Adds a line to the estimate, or changes one: hours, a part or a charge. */
export function EstimateLineDialog({
  workspaceId,
  job,
  line,
  mutations,
  open,
  onOpenChange,
}: DialogProps & {
  /** Null: a new line. */
  line: ServiceJobLine | null;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useJobError();
  const save = mutations.saveEstimate;
  const [kind, setKind] = useState<ServiceJobLine["kind"]>("labour");
  const [item, setItem] = useState<PartItem | null>(null);
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setKind(line?.kind ?? "labour");
    setItem(line?.item ?? null);
    setDescription(line?.description ?? "");
    setQuantity(line?.quantity ?? "1");
    setUnitPrice(trimZeros(line?.unitPrice ?? null));
    setError(null);
  }, [open]);

  const labour = kind === "labour";
  const price = typedDecimal(unitPrice);
  // Labour has an hourly price; a typed line's words say what it is.
  const words =
    description.trim() || (labour ? t("service:jobs.lines.labourDefault") : "");
  const ready =
    (Boolean(words) || item !== null) &&
    isQuantity(quantity) &&
    (!price || isQuantity(price, true));

  const submit = () => {
    setError(null);
    const next: EstimateLineDraft = {
      // With its id a line keeps its price; an emptied price asks for the
      // usual one again.
      ...(line && (price || !job.pricesShown) ? { id: line.id } : {}),
      kind,
      itemId: kind === "part" ? (item?.id ?? null) : null,
      ...(words ? { description: words } : {}),
      quantity,
      ...(price ? { unitPrice: price } : {}),
    };
    const lines = estimateInput(job.estimate.lines);
    save.mutate(
      {
        lines: line
          ? lines.map((one) => (one.id === line.id ? next : one))
          : [...lines, next],
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={
        line
          ? t("service:jobs.estimate.editLine")
          : t("service:jobs.estimate.newLine")
      }
      submitLabel={
        line ? t("service:jobs.edit.submit") : t("service:jobs.parts.add")
      }
      submitDisabled={!ready}
      pending={save.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <FormField id={id("kind")} label={t("service:jobs.lines.kind")}>
          <OptionSelect
            id={id("kind")}
            value={kind}
            onChange={(value) => {
              if (!value) return;
              setKind(value as ServiceJobLine["kind"]);
              setItem(null);
            }}
            options={[
              { value: "labour", label: t("service:jobs.lines.kinds.labour") },
              { value: "part", label: t("service:jobs.lines.kinds.part") },
              { value: "charge", label: t("service:jobs.lines.kinds.charge") },
            ]}
          />
        </FormField>
        {kind === "part" ? (
          <FormField id={id("item")} label={t("service:jobs.lines.item")}>
            <PartPicker
              id={id("item")}
              workspaceId={workspaceId}
              value={item}
              noneLabel={t("service:jobs.lines.noItem")}
              onChange={(next) => {
                setItem(next);
                // Another item: its own name and price.
                setDescription("");
                setUnitPrice("");
              }}
            />
          </FormField>
        ) : (
          <FormField
            id={id("description")}
            label={t("service:jobs.lines.description")}
          >
            <Input
              id={id("description")}
              maxLength={500}
              autoComplete="off"
              value={description}
              placeholder={
                labour
                  ? t("service:jobs.lines.labourDefault")
                  : t("service:jobs.parts.chargePlaceholder")
              }
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        )}
      </div>
      {kind === "part" && (
        <FormField id={id("words")} label={t("service:jobs.lines.description")}>
          <Input
            id={id("words")}
            maxLength={500}
            autoComplete="off"
            value={description}
            placeholder={item?.name}
            onChange={(event) => setDescription(event.target.value)}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("quantity")}
          label={
            labour
              ? t("service:jobs.lines.hours")
              : t("service:jobs.lines.quantity")
          }
        >
          <QuantityInput
            id={id("quantity")}
            value={quantity}
            unitCode={labour ? null : item?.unit}
            decimals={labour ? undefined : item?.decimals}
            onChange={setQuantity}
          />
        </FormField>
        {job.pricesShown && (
          <FormField
            id={id("price")}
            label={
              labour
                ? t("service:jobs.lines.hourPrice")
                : t("service:jobs.lines.unitPrice")
            }
          >
            <PriceInput
              id={id("price")}
              value={unitPrice}
              currency={job.currency}
              placeholder={t("service:jobs.lines.usualPrice")}
              onChange={setUnitPrice}
            />
          </FormField>
        )}
      </div>
    </FormDialog>
  );
}
