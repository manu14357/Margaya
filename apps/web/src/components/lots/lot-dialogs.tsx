import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { LotDetail, LotHold, UpdateLotInput } from "@/fetchers/lots/lots";
import type { LotMutations } from "@/hooks/mutations/lots/use-lot-mutations";
import { useLots } from "@/hooks/queries/lots/use-lots";
import { type PostingProblem, readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { useHoldSourceLabels, useLotError } from "./lot-ui";

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** A reason the API takes: at least three letters. */
const isReason = (value: string) => value.trim().length >= 3;

type Draft = {
  number: string;
  expiresOn: string;
  manufacturedOn: string;
  supplierLot: string;
  supplierName: string;
  notes: string;
  reason: string;
  properties: Record<string, string | boolean>;
};

const draftOf = (lot: LotDetail): Draft => ({
  number: lot.number,
  expiresOn: lot.expiresOn ?? "",
  manufacturedOn: lot.manufacturedOn ?? "",
  supplierLot: lot.supplierLot ?? "",
  supplierName: lot.supplierName ?? "",
  notes: lot.notes ?? "",
  reason: "",
  properties: Object.fromEntries(
    lot.properties.map(({ id, type, value }) => [
      id,
      type === "boolean" ? value === true : value === null ? "" : `${value}`,
    ]),
  ),
});

/** Only what changed is sent, so two people rarely undo each other. */
export function lotChanges(lot: LotDetail, draft: Draft): UpdateLotInput {
  const before = draftOf(lot);
  const input: UpdateLotInput = {};
  if (draft.number.trim() !== before.number) input.number = draft.number.trim();
  for (const key of [
    "expiresOn",
    "manufacturedOn",
    "supplierLot",
    "supplierName",
    "notes",
  ] as const) {
    if (draft[key].trim() !== before[key]) input[key] = orNull(draft[key]);
  }
  if (input.expiresOn !== undefined) input.reason = draft.reason.trim();
  const properties: NonNullable<UpdateLotInput["properties"]> = {};
  for (const { id, type } of lot.properties) {
    const value = draft.properties[id] ?? "";
    if (value === before.properties[id]) continue;
    properties[id] =
      typeof value === "boolean"
        ? value
        : value.trim() === ""
          ? null
          : type === "number"
            ? Number(value)
            : value.trim();
  }
  if (Object.keys(properties).length > 0) input.properties = properties;
  return input;
}

export function LotEditDialog({
  lot,
  update,
  open,
  onOpenChange,
}: DialogProps & { lot: LotDetail; update: LotMutations["update"] }) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useLotError();
  const [draft, setDraft] = useState(() => draftOf(lot));
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(lot));
    setError(null);
  }, [open]);

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const changes = lotChanges(lot, draft);
  const newExpiry = changes.expiresOn !== undefined;
  const field = (
    key: "supplierLot" | "supplierName" | "number",
    max: number,
  ) => (
    <FormField id={`${base}-${key}`} label={t(FIELD_LABELS[key])}>
      <Input
        id={`${base}-${key}`}
        value={draft[key]}
        maxLength={max}
        onChange={(event) => set({ [key]: event.target.value })}
      />
    </FormField>
  );
  const day = (key: "expiresOn" | "manufacturedOn") => (
    <FormField id={`${base}-${key}`} label={t(FIELD_LABELS[key])}>
      <Input
        id={`${base}-${key}`}
        type="date"
        value={draft[key]}
        onChange={(event) => set({ [key]: event.target.value })}
      />
    </FormField>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("lots:page.edit.title", { number: lot.number })}
      submitLabel={t("lots:page.edit.submit")}
      submitDisabled={
        Object.keys(changes).length === 0 ||
        !draft.number.trim() ||
        (newExpiry && !isReason(draft.reason))
      }
      pending={update.isPending}
      error={error}
      onSubmit={() =>
        update.mutate(changes, {
          onSuccess: () => {
            toast.success(t("lots:page.toast.saved"));
            onOpenChange(false);
          },
          onError: (caught) => setError(explain(caught)),
        })
      }
    >
      {field("number", 100)}
      <div className="grid gap-4 sm:grid-cols-2">
        {day("expiresOn")}
        {day("manufacturedOn")}
      </div>
      {newExpiry && (
        <FormField
          id={`${base}-reason`}
          label={t("lots:page.edit.expiryReason")}
          hint={t("lots:page.edit.expiryReasonHint")}
        >
          <Input
            id={`${base}-reason`}
            value={draft.reason}
            maxLength={1000}
            onChange={(event) => set({ reason: event.target.value })}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("supplierLot", 200)}
        {field("supplierName", 200)}
      </div>
      {lot.properties.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {lot.properties.map((property) => {
            const id = `${base}-property-${property.id}`;
            const value = draft.properties[property.id] ?? "";
            const change = (next: string | boolean) =>
              set({ properties: { ...draft.properties, [property.id]: next } });
            return (
              <FormField key={property.id} id={id} label={property.label}>
                {typeof value === "boolean" ? (
                  <Switch id={id} checked={value} onCheckedChange={change} />
                ) : property.type === "select" ? (
                  <OptionSelect
                    id={id}
                    value={value || null}
                    noneLabel={t("lots:page.edit.noValue")}
                    options={property.options.map((option) => ({
                      value: option,
                      label: option,
                    }))}
                    onChange={(next) => change(next ?? "")}
                  />
                ) : (
                  <Input
                    id={id}
                    type={
                      property.type === "date"
                        ? "date"
                        : property.type === "number"
                          ? "number"
                          : "text"
                    }
                    step="any"
                    maxLength={500}
                    value={value}
                    onChange={(event) => change(event.target.value)}
                  />
                )}
              </FormField>
            );
          })}
        </div>
      )}
      <FormField id={`${base}-notes`} label={t("lots:page.fields.notes")}>
        <Textarea
          id={`${base}-notes`}
          value={draft.notes}
          maxLength={4000}
          onChange={(event) => set({ notes: event.target.value })}
        />
      </FormField>
    </FormDialog>
  );
}

const FIELD_LABELS = {
  number: "lots:page.fields.number",
  expiresOn: "lots:page.fields.expiresOn",
  manufacturedOn: "lots:page.fields.manufacturedOn",
  supplierLot: "lots:page.fields.supplierLot",
  supplierName: "lots:page.fields.supplierName",
} as const;

export type ReasonStep = "hold" | "reject" | "accept";

/** Hold, reject or accept a lot: each needs a reason, kept in its history. */
export function LotReasonDialog({
  step,
  lot,
  mutations,
  onClose,
}: {
  step: ReasonStep | null;
  lot: LotDetail;
  mutations: LotMutations;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useLotError();
  const { keyFor, settle } = useSubmissionKey();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The words stay while the dialog closes.
  const [shown, setShown] = useState<ReasonStep>("hold");
  useEffect(() => {
    if (!step) return;
    setShown(step);
    setReason("");
    setError(null);
  }, [step]);

  const { number } = lot;
  const texts = {
    hold: {
      title: t("lots:page.hold.title", { number }),
      description: t("lots:page.hold.description"),
      submit: t("lots:page.hold.submit"),
      done: t("lots:page.toast.held", { number }),
    },
    reject: {
      title: t("lots:page.reject.title", { number }),
      description: t("lots:page.reject.description"),
      submit: t("lots:page.reject.submit"),
      done: t("lots:page.toast.rejected", { number }),
    },
    accept: {
      title: t("lots:page.accept.title", { number }),
      description: t("lots:page.accept.description"),
      submit: t("lots:page.accept.submit"),
      done: t("lots:page.toast.accepted", { number }),
    },
  }[shown];
  const mutation = mutations[shown];

  return (
    <FormDialog
      open={step !== null}
      onOpenChange={(open) => !open && onClose()}
      title={texts.title}
      description={texts.description}
      submitLabel={texts.submit}
      submitDisabled={!isReason(reason)}
      pending={mutation.isPending}
      error={error}
      onSubmit={() => {
        const text = reason.trim();
        mutation.mutate(
          { reason: text, idempotencyKey: keyFor(`${shown} ${text}`) },
          {
            onSuccess: () => {
              settle();
              toast.success(texts.done);
              onClose();
            },
            onError: (caught) => {
              settle(caught);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      <FormField id={id} label={t("lots:page.reason")}>
        <Textarea
          id={id}
          value={reason}
          maxLength={1000}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Releases one hold; the lot is free once no other hold is open. */
export function ReleaseHoldDialog({
  hold,
  lot,
  release,
  onClose,
}: {
  hold: LotHold | null;
  lot: LotDetail;
  release: LotMutations["release"];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useLotError();
  const sources = useHoldSourceLabels();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<LotHold | null>(null);
  useEffect(() => {
    if (!hold) return;
    setShown(hold);
    setNote("");
    setError(null);
  }, [hold]);
  const others =
    lot.holds.filter((other) => !other.releasedAt).length > 1 ||
    lot.status === "rejected";

  return (
    <FormDialog
      open={hold !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("lots:page.release.title", { number: lot.number })}
      description={
        others
          ? t("lots:page.release.descriptionOthers")
          : t("lots:page.release.description")
      }
      submitLabel={t("lots:page.release.submit")}
      pending={release.isPending}
      error={error}
      onSubmit={() =>
        hold &&
        release.mutate(
          { holdId: hold.id, note: orNull(note) },
          {
            onSuccess: () => {
              toast.success(
                t("lots:page.toast.released", { number: lot.number }),
              );
              onClose();
            },
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      {shown && (
        <p className="break-words rounded-md border border-border px-3 py-2 text-sm">
          <span className="block text-muted-foreground text-xs">
            {sources[shown.source]}
          </span>
          {shown.reason}
        </p>
      )}
      <FormField id={id} label={t("lots:page.release.note")}>
        <Textarea
          id={id}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

const placeKey = (place: {
  site: { id: string };
  bin: { id: string } | null;
}) => `${place.site.id} ${place.bin?.id ?? ""}`;

/** Gives a part of a batch its own number, where it lies. */
export function SplitLotDialog({
  lot,
  split,
  open,
  onOpenChange,
  onSplit,
}: DialogProps & {
  lot: LotDetail;
  split: LotMutations["split"];
  onSplit: (created: { lotId: string; number: string }) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useLotError();
  const format = useFormatQuantity();
  const { keyFor, settle } = useSubmissionKey();
  const places = lot.stock ?? [];
  const [place, setPlace] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("");
  const [number, setNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setPlace(places[0] ? placeKey(places[0]) : null);
    setQuantity("");
    setNumber("");
    setError(null);
  }, [open]);
  const chosen = places.find((entry) => placeKey(entry) === place);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("lots:page.split.title", { number: lot.number })}
      description={t("lots:page.split.description")}
      submitLabel={t("lots:page.split.submit")}
      submitDisabled={!chosen || !isQuantity(quantity)}
      pending={split.isPending}
      error={error}
      onSubmit={() => {
        if (!chosen) return;
        const input = {
          siteId: chosen.site.id,
          binId: chosen.bin?.id ?? null,
          quantity,
          number: orNull(number),
        };
        split.mutate(
          { ...input, idempotencyKey: keyFor(JSON.stringify(input)) },
          {
            onSuccess: (created) => {
              settle();
              toast.success(
                t("lots:page.toast.split", { number: created.number }),
              );
              onOpenChange(false);
              onSplit(created);
            },
            onError: (caught) => {
              settle(caught);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      {places.length > 1 && (
        <FormField id={`${base}-place`} label={t("lots:page.split.place")}>
          <OptionSelect
            id={`${base}-place`}
            value={place}
            onChange={setPlace}
            options={places.map((entry) => ({
              value: placeKey(entry),
              label: `${placeText(entry)} · ${format(entry.onHand, lot.item.unitCode)}`,
            }))}
          />
        </FormField>
      )}
      <FormField
        id={`${base}-quantity`}
        label={t("lots:page.split.quantity")}
        hint={
          chosen &&
          t("lots:page.split.there", {
            quantity: format(chosen.onHand, lot.item.unitCode),
          })
        }
      >
        <QuantityInput
          id={`${base}-quantity`}
          value={quantity}
          onChange={setQuantity}
          unitCode={lot.item.unitCode}
        />
      </FormField>
      <FormField
        id={`${base}-number`}
        label={t("lots:page.split.number")}
        hint={t("lots:page.split.numberHint")}
      >
        <Input
          id={`${base}-number`}
          value={number}
          maxLength={100}
          autoComplete="off"
          onChange={(event) => setNumber(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** "Main store / A-01", or the site alone for stock without a location. */
export const placeText = (place: {
  site: { name: string };
  bin: { code: string } | null;
}) => (place.bin ? `${place.site.name} / ${place.bin.code}` : place.site.name);

/** Puts other batches of the same item into this one. */
export function MergeLotsDialog({
  workspaceId,
  lot,
  merge,
  open,
  onOpenChange,
}: DialogProps & {
  workspaceId: string;
  lot: LotDetail;
  merge: LotMutations["merge"];
}) {
  const { t } = useTranslation();
  const explain = useLotError();
  const format = useFormatQuantity();
  const day = useDay();
  const { keyFor, settle } = useSubmissionKey();
  const describeStock = useDescribeStockProblem();
  const preflight = usePreflight<boolean>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const list = useLots(
    workspaceId,
    {
      itemId: lot.item.id,
      status: "available",
      kind: "batch",
      view: "in_stock",
    },
    open,
  );
  const others = useMemo(
    () =>
      (list.data?.pages.flatMap((page) => page.lots) ?? []).filter(
        (other) => other.id !== lot.id,
      ),
    [list.data, lot.id],
  );
  useEffect(() => {
    if (!open) return;
    setChosen([]);
    setError(null);
  }, [open]);

  const describe = (problem: PostingProblem) => {
    switch (problem.code) {
      case "merge_earliest_expiry":
        return t("lots:page.merge.earliestExpiry", {
          lot: String(problem.values?.lot ?? lot.number),
          date: day(String(problem.values?.expiresOn ?? "")),
        });
      case "merge_details_differ":
        return t("lots:page.merge.detailsDiffer");
      default:
        return describeStock(problem);
    }
  };
  const submit = async () => {
    setError(null);
    await preflight.run(async (acknowledgedWarnings) => {
      try {
        await merge.mutateAsync({
          lotIds: chosen,
          acknowledgedWarnings,
          idempotencyKey: keyFor(JSON.stringify(chosen)),
        });
      } catch (caught) {
        settle(caught);
        // Warnings go to the dialog; anything else is said here.
        if (readPreflight(caught)) throw caught;
        setError(explain(caught));
        return false;
      }
      settle();
      toast.success(t("lots:page.toast.merged", { number: lot.number }));
      onOpenChange(false);
      return true;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("lots:page.merge.title", { number: lot.number })}
        description={t("lots:page.merge.description")}
        submitLabel={
          chosen.length > 0
            ? t("lots:page.merge.submit", { count: chosen.length })
            : t("lots:page.merge.submitNone")
        }
        submitDisabled={chosen.length === 0}
        pending={preflight.pending}
        error={error}
        onSubmit={() => void submit()}
      >
        {list.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : others.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("lots:page.merge.none")}
          </p>
        ) : (
          <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
            {others.map((other) => (
              <li key={other.id}>
                {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                  <Checkbox
                    checked={chosen.includes(other.id)}
                    disabled={chosen.length >= 50 && !chosen.includes(other.id)}
                    onCheckedChange={(checked) =>
                      setChosen(
                        checked
                          ? [...chosen, other.id]
                          : chosen.filter((id) => id !== other.id),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1 break-words font-medium">
                    {other.number}
                    {other.expiresOn && (
                      <span className="block font-normal text-muted-foreground text-xs">
                        {t("lots:list.expiresOn", {
                          date: day(other.expiresOn),
                        })}
                      </span>
                    )}
                  </span>
                  {other.onHand && (
                    <span className="shrink-0 tabular-nums">
                      {format(other.onHand, other.item.unitCode)}
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        )}
      </FormDialog>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}
