import { Link } from "@tanstack/react-router";
import {
  MoreHorizontal,
  PackageMinus,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  inventoryErrorText,
  useSubmissionKey,
} from "@/components/inventory/count-errors";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
  stockItemCode,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { ItemPicker } from "@/components/item-method/item-picker";
import {
  KnownLotsField,
  knownLotInputs,
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { Money } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import type {
  MaintenancePart,
  MaintenancePartList,
  PartOwner,
} from "@/fetchers/maintenance/parts";
import {
  type MaintenancePartMutations,
  useMaintenancePartMutations,
} from "@/hooks/mutations/maintenance/use-maintenance-part-mutations";
import { useMaintenanceParts } from "@/hooks/queries/maintenance/use-maintenance-parts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  LoadError,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "./maintenance-common";

// Spare parts on a maintenance order or plan. A plan's parts are copied onto
// each order it creates. On an order, what is not issued yet is reserved;
// issuing takes it from stock, bringing back puts it there again.

const PART_KINDS = ["part", "material", "consumable", "tool"] as const;
const tracked = (part: MaintenancePart) =>
  part.item.tracking === "batch" || part.item.tracking === "serial";
const itemText = (part: MaintenancePart) =>
  `${stockItemCode(part.item)} · ${part.item.name}`;

/** Sends a write that may be asked about first (warnings), once. */
function usePartCall() {
  const { t } = useTranslation();
  const describe = useDescribeStockProblem();
  const preflight = usePreflight<true>();
  const submission = useSubmissionKey();
  const explain = (caught: unknown) => {
    const asked = readPreflight(caught);
    if (asked)
      return asked.problems.map((problem) => describe(problem)).join(" ");
    return inventoryErrorText(caught, "") || t("maintenance:spareParts.failed");
  };
  const run = async (
    content: unknown,
    send: (extra: {
      acknowledgedWarnings: string[];
      idempotencyKey: string;
    }) => Promise<unknown>,
    onError: (message: string) => void,
  ) => {
    const idempotencyKey = submission.keyFor(JSON.stringify(content));
    await preflight
      .run(async (acknowledgedWarnings) => {
        try {
          await send({ acknowledgedWarnings, idempotencyKey });
          submission.settle();
          return true;
        } catch (caught) {
          submission.settle(caught);
          if (!readPreflight(caught)) onError(explain(caught));
          throw caught;
        }
      })
      .catch(() => undefined);
  };
  return {
    run,
    explain,
    pending: preflight.pending,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

type Step =
  | { step: "add" }
  | { step: "edit" | "issue" | "return" | "remove"; part: MaintenancePart };

export function SparePartsSection({
  workspaceId,
  owner,
}: {
  workspaceId: string;
  owner: PartOwner;
}) {
  const { t } = useTranslation();
  const { canReadStock } = useWorkspacePermission();
  const query = useMaintenanceParts(owner);
  const mutations = useMaintenancePartMutations(owner);
  const [step, setStep] = useState<Step | null>(null);
  const list = query.data;
  const forbidden =
    query.error instanceof HttpError && query.error.status === 403;
  const close = (next: boolean) => !next && setStep(null);
  const isOrder = owner.kind === "order";

  return (
    <RecordSection
      id={isOrder ? "order-spare-parts" : "plan-spare-parts"}
      title={t("maintenance:spareParts.title")}
      actions={
        list?.canEdit && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => setStep({ step: "add" })}
          >
            <Plus aria-hidden />
            {t("maintenance:spareParts.add")}
          </Button>
        )
      }
    >
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : forbidden ? (
        <SectionEmpty>{t("maintenance:spareParts.noAccess")}</SectionEmpty>
      ) : query.isError || !list ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <>
          {list.parts.length === 0 ? (
            <SectionEmpty>
              {isOrder
                ? t("maintenance:spareParts.emptyOrder")
                : t("maintenance:spareParts.emptyPlan")}
            </SectionEmpty>
          ) : (
            <SectionList>
              {list.parts.map((part) => (
                <PartRow
                  key={part.id}
                  part={part}
                  list={list}
                  isOrder={isOrder}
                  onStep={(next) => setStep({ step: next, part })}
                />
              ))}
            </SectionList>
          )}
          {isOrder && (list.documents.length > 0 || list.issuedValue) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 pt-2 text-muted-foreground text-xs">
              {list.documents.length > 0 && (
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{t("maintenance:spareParts.documents")}</span>
                  {list.documents.map((document) =>
                    canReadStock() ? (
                      <Link
                        key={document.id}
                        to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                        params={{ workspaceId, documentId: document.id }}
                        className="font-mono underline-offset-4 hover:text-foreground hover:underline"
                      >
                        {document.number}
                      </Link>
                    ) : (
                      <span key={document.id} className="font-mono">
                        {document.number}
                      </span>
                    ),
                  )}
                </span>
              )}
              {list.issuedValue !== null && list.currency && (
                <span>
                  {t("maintenance:spareParts.issuedValue")}{" "}
                  <Money value={list.issuedValue} currency={list.currency} />
                </span>
              )}
            </div>
          )}
          {isOrder &&
            !list.canIssue &&
            list.canEdit &&
            list.parts.some((part) => part.stocked) && (
              <p className="px-1 pt-1 text-muted-foreground text-xs">
                {t("maintenance:spareParts.issueHint")}
              </p>
            )}
        </>
      )}
      <AddPartDialog
        workspaceId={workspaceId}
        mutations={mutations}
        open={step?.step === "add"}
        onOpenChange={close}
      />
      {step && step.step !== "add" && (
        <>
          <EditPartDialog
            workspaceId={workspaceId}
            part={step.part}
            mutations={mutations}
            open={step.step === "edit"}
            onOpenChange={close}
          />
          {isOrder && (
            <MovePartDialog
              workspaceId={workspaceId}
              part={step.part}
              mutations={mutations}
              direction={step.step === "return" ? "in" : "out"}
              open={step.step === "issue" || step.step === "return"}
              onOpenChange={close}
            />
          )}
          <ConfirmDelete
            name={itemText(step.part)}
            title={t("maintenance:spareParts.removeTitle")}
            action={t("maintenance:spareParts.remove")}
            description={t("maintenance:spareParts.removeDescription", {
              name: itemText(step.part),
            })}
            open={step.step === "remove"}
            onOpenChange={close}
            pending={mutations.remove.isPending}
            onConfirm={() =>
              mutations.remove.mutate(step.part.id, {
                onSuccess: () => {
                  toast.success(t("maintenance:spareParts.toast.removed"));
                  setStep(null);
                },
                onError: (caught) =>
                  toast.error(
                    inventoryErrorText(caught, "") ||
                      t("maintenance:spareParts.failed"),
                  ),
              })
            }
          />
        </>
      )}
    </RecordSection>
  );
}

function PartRow({
  part,
  list,
  isOrder,
  onStep,
}: {
  part: MaintenancePart;
  list: MaintenancePartList;
  isOrder: boolean;
  onStep: (step: "edit" | "issue" | "return" | "remove") => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const unit = part.item.unitCode;
  const issued = Number(part.issuedQuantity) > 0;
  const canIssue =
    list.canIssue &&
    list.open &&
    part.stocked &&
    Number(part.reservedQuantity) > 0;
  const canReturn = list.canIssue && issued;
  const canRemove = list.canEdit && !issued;
  const any = list.canEdit || canIssue || canReturn;
  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2 text-sm sm:items-center">
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_7rem] sm:items-center">
        <span className="min-w-0">
          <span className="block break-words">
            <span className="font-mono text-muted-foreground text-xs">
              {stockItemCode(part.item)}
            </span>{" "}
            {part.item.name}
          </span>
          <MetaLine
            parts={[
              isOrder && issued
                ? t("maintenance:spareParts.issued", {
                    quantity: format(part.issuedQuantity, unit),
                  })
                : null,
              isOrder && Number(part.reservedQuantity) > 0
                ? t("maintenance:spareParts.reserved", {
                    quantity: format(part.reservedQuantity, unit),
                  })
                : null,
              part.site?.name ?? null,
              part.bin?.name ?? null,
              part.stocked ? null : t("maintenance:spareParts.notStocked"),
              part.note,
            ]}
          />
        </span>
        <span className="text-muted-foreground text-xs tabular-nums sm:text-right sm:text-foreground sm:text-sm">
          {format(part.quantity, unit)}
        </span>
      </div>
      {canIssue && (
        <Button
          variant="ghost"
          size="xs"
          className="hidden sm:inline-flex"
          onClick={() => onStep("issue")}
        >
          <PackageMinus aria-hidden />
          {t("maintenance:spareParts.issue")}
        </Button>
      )}
      {any && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("maintenance:spareParts.actionsFor", {
                  name: itemText(part),
                })}
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {canIssue && (
              <MenuItem onClick={() => onStep("issue")}>
                <PackageMinus aria-hidden />
                {t("maintenance:spareParts.issue")}
              </MenuItem>
            )}
            {canReturn && (
              <MenuItem onClick={() => onStep("return")}>
                <Undo2 aria-hidden />
                {t("maintenance:spareParts.bringBack")}
              </MenuItem>
            )}
            {list.canEdit && (
              <MenuItem onClick={() => onStep("edit")}>
                <Pencil aria-hidden />
                {t("maintenance:spareParts.edit")}
              </MenuItem>
            )}
            {canRemove && (
              <>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => onStep("remove")}
                >
                  <Trash2 aria-hidden />
                  {t("maintenance:spareParts.remove")}
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      )}
    </li>
  );
}

type DialogProps = {
  workspaceId: string;
  mutations: MaintenancePartMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function AddPartDialog({
  workspaceId,
  mutations,
  open,
  onOpenChange,
}: DialogProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const call = usePartCall();
  const { canReadStock } = useWorkspacePermission();
  const [item, setItem] = useState<ItemPickerItem | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [siteId, setSiteId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setItem(null);
    setQuantity("1");
    setSiteId(null);
    setNote("");
    setError(null);
  }, [open]);

  const ready = item !== null && isQuantity(quantity);
  const submit = () => {
    if (!item) return;
    setError(null);
    mutations.add.mutate(
      { itemId: item.id, quantity, siteId, note: orNull(note) },
      {
        onSuccess: () => {
          toast.success(t("maintenance:spareParts.toast.added"));
          onOpenChange(false);
        },
        onError: (caught) => setError(call.explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("maintenance:spareParts.addTitle")}
      description={t("maintenance:spareParts.addDescription")}
      submitLabel={t("maintenance:spareParts.add")}
      submitDisabled={!ready}
      pending={mutations.add.isPending}
      error={error}
      onSubmit={submit}
    >
      <ItemPicker
        workspaceId={workspaceId}
        kinds={PART_KINDS}
        value={item}
        onChange={setItem}
        label={t("maintenance:spareParts.item")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("quantity")}
          label={t("maintenance:spareParts.quantity")}
        >
          <QuantityInput
            id={id("quantity")}
            value={quantity}
            unitCode={item?.unit.code}
            onChange={setQuantity}
          />
        </FormField>
        {canReadStock() && (
          <FormField
            id={id("site")}
            label={t("maintenance:spareParts.site")}
            hint={t("maintenance:spareParts.siteHint")}
          >
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={siteId}
              onChange={setSiteId}
              noneLabel={t("maintenance:spareParts.anySite")}
            />
          </FormField>
        )}
      </div>
      <FormField id={id("note")} label={t("maintenance:spareParts.note")}>
        <Input
          id={id("note")}
          maxLength={500}
          autoComplete="off"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function EditPartDialog({
  workspaceId,
  part,
  mutations,
  open,
  onOpenChange,
}: DialogProps & { part: MaintenancePart }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const call = usePartCall();
  const { canReadStock } = useWorkspacePermission();
  const [quantity, setQuantity] = useState(part.quantity);
  const [siteId, setSiteId] = useState<string | null>(part.site?.id ?? null);
  const [note, setNote] = useState(part.note ?? "");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setQuantity(part.quantity);
    setSiteId(part.site?.id ?? null);
    setNote(part.note ?? "");
    setError(null);
  }, [open]);

  const submit = () => {
    setError(null);
    mutations.update.mutate(
      {
        partId: part.id,
        input: {
          quantity,
          siteId,
          ...(siteId !== (part.site?.id ?? null) ? { binId: null } : {}),
          note: orNull(note),
        },
      },
      {
        onSuccess: () => {
          toast.success(t("maintenance:spareParts.toast.saved"));
          onOpenChange(false);
        },
        onError: (caught) => setError(call.explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("maintenance:spareParts.editTitle")}
      description={itemText(part)}
      submitLabel={t("maintenance:common.save")}
      submitDisabled={!isQuantity(quantity)}
      pending={mutations.update.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("quantity")}
          label={t("maintenance:spareParts.quantity")}
          hint={
            Number(part.issuedQuantity) > 0
              ? t("maintenance:spareParts.atLeastIssued")
              : undefined
          }
        >
          <QuantityInput
            id={id("quantity")}
            value={quantity}
            unitCode={part.item.unitCode}
            onChange={setQuantity}
          />
        </FormField>
        {canReadStock() && (
          <FormField id={id("site")} label={t("maintenance:spareParts.site")}>
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={siteId}
              onChange={setSiteId}
              noneLabel={t("maintenance:spareParts.anySite")}
            />
          </FormField>
        )}
      </div>
      <FormField id={id("note")} label={t("maintenance:spareParts.note")}>
        <Input
          id={id("note")}
          maxLength={500}
          autoComplete="off"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Issue from stock ("out") or bring back to stock ("in"). */
function MovePartDialog({
  workspaceId,
  part,
  mutations,
  direction,
  open,
  onOpenChange,
}: DialogProps & { part: MaintenancePart; direction: "in" | "out" }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const format = useFormatQuantity();
  const call = usePartCall();
  const out = direction === "out";
  const most = out ? part.reservedQuantity : part.issuedQuantity;
  const [quantity, setQuantity] = useState(most);
  const [siteId, setSiteId] = useState<string | null>(part.site?.id ?? null);
  const [binId, setBinId] = useState<string | null>(part.bin?.id ?? null);
  const [lots, setLots] = useState<LotLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setQuantity(most);
    setSiteId(part.site?.id ?? null);
    setBinId(part.bin?.id ?? null);
    setLots([]);
    setError(null);
  }, [open]);

  const withLots = out && tracked(part);
  // Coming back: only a part of several lots has to be named.
  const held = part.issuedLots.map((lot) => ({
    lotId: lot.id,
    number: lot.number,
    left: lot.quantity,
  }));
  const known = knownLotInputs(held, quantity, lots);
  const ready =
    isQuantity(quantity) &&
    (out
      ? !withLots || lotsComplete(quantity, lots, "out")
      : Number(quantity) <= Number(most) && known.ready);

  const submit = () => {
    setError(null);
    const [only, ...others] = held;
    const coming =
      known.lots ??
      (only && others.length === 0
        ? [{ lotId: only.lotId, quantity }]
        : undefined);
    const leaving = withLots
      ? lotInputs(lots).flatMap((lot) =>
          "lotId" in lot ? [{ lotId: lot.lotId, quantity: lot.quantity }] : [],
        )
      : undefined;
    const named = out ? leaving : coming;
    const what = {
      quantity,
      binId,
      ...(out ? { siteId } : {}),
      ...(named ? { lots: named } : {}),
    };
    void call.run(
      [part.id, direction, what],
      async (extra) => {
        const input = { ...what, ...extra };
        if (out) {
          await mutations.issue.mutateAsync({ partId: part.id, input });
        } else {
          await mutations.bringBack.mutateAsync({ partId: part.id, input });
        }
        toast.success(
          out
            ? t("maintenance:spareParts.toast.issued")
            : t("maintenance:spareParts.toast.returned"),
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
          out
            ? t("maintenance:spareParts.issueTitle")
            : t("maintenance:spareParts.returnTitle")
        }
        description={
          out
            ? t("maintenance:spareParts.issueDescription", {
                name: itemText(part),
              })
            : t("maintenance:spareParts.returnDescription", {
                name: itemText(part),
              })
        }
        submitLabel={
          out
            ? t("maintenance:spareParts.issue")
            : t("maintenance:spareParts.bringBack")
        }
        submitDisabled={!ready}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={id("quantity")}
          label={t("maintenance:spareParts.quantity")}
          hint={
            out
              ? t("maintenance:spareParts.reserved", {
                  quantity: format(part.reservedQuantity, part.item.unitCode),
                })
              : t("maintenance:spareParts.issued", {
                  quantity: format(part.issuedQuantity, part.item.unitCode),
                })
          }
        >
          <QuantityInput
            id={id("quantity")}
            value={quantity}
            unitCode={part.item.unitCode}
            onChange={setQuantity}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          {out && (
            <FormField id={id("site")} label={t("maintenance:spareParts.site")}>
              <SitePicker
                id={id("site")}
                workspaceId={workspaceId}
                value={siteId}
                onChange={(next) => {
                  setSiteId(next);
                  setBinId(null);
                  setLots([]);
                }}
                noneLabel={t("maintenance:spareParts.onlySite")}
              />
            </FormField>
          )}
          <FormField
            id={id("bin")}
            label={t("maintenance:spareParts.bin")}
            hint={out ? undefined : t("maintenance:spareParts.binBackHint")}
          >
            <BinPicker
              id={id("bin")}
              workspaceId={workspaceId}
              siteId={siteId}
              itemId={part.item.id}
              unitCode={part.item.unitCode}
              noneLabel={t("maintenance:spareParts.anyBin")}
              value={binId}
              onChange={(next) => {
                setBinId(next);
                if (out) setLots([]);
              }}
            />
          </FormField>
        </div>
        {withLots && isQuantity(quantity) && (
          <LotLinesField
            workspaceId={workspaceId}
            itemId={part.item.id}
            siteId={siteId}
            binId={binId}
            direction="out"
            quantity={quantity}
            value={lots}
            onChange={setLots}
          />
        )}
        {!out && (
          <KnownLotsField
            lots={held}
            unit={{
              code: part.item.unitCode,
              decimals: part.item.unitDecimals,
            }}
            serial={part.item.tracking === "serial"}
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
