import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateDocumentInput,
  StockDocument,
  StockDocumentKind,
} from "@/fetchers/inventory/documents";
import {
  useCreateDocument,
  useDocumentActions,
} from "@/hooks/mutations/inventory/use-document-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { OptionSelect } from "../maintenance/maintenance-common";
import { type Incoterm, IncotermSelect } from "../purchasing/shipping-terms";
import { inventoryErrorText } from "./count-errors";
import { FormField, useFormSite } from "./document-fields";
import { PURPOSES, useDocumentLabels } from "./document-labels";
import { SitePicker } from "./pickers";

type Purpose = CreateDocumentInput["purpose"];

/** Starts a stock document, or changes the details of a draft. */
/** Work orders make the issues; nobody makes one here. */
type MadeKind = Exclude<StockDocumentKind, "issue">;

export function DocumentFormDialog({
  workspaceId,
  document,
  open,
  onOpenChange,
  defaultKind,
  defaultSiteId,
  onSaved,
}: {
  workspaceId: string;
  /** Left out: a new document. */
  document?: StockDocument;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultKind?: StockDocumentKind;
  defaultSiteId?: string;
  onSaved?: (document: StockDocument) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const labels = useDocumentLabels();
  const { canMoveStock, canAdjustStock } = useWorkspacePermission();
  const create = useCreateDocument(workspaceId);
  const { update } = useDocumentActions(workspaceId, document?.id ?? "");
  const kinds: MadeKind[] = [
    ...(canMoveStock() ? (["receipt", "shipment", "transfer"] as const) : []),
    ...(canAdjustStock() ? (["adjustment"] as const) : []),
  ];

  const [kindChoice, setKind] = useState<MadeKind>("receipt");
  const [site, setSite] = useState<string | null>(null);
  const [toSiteId, setToSiteId] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<string | null>(null);
  const [partnerName, setPartnerName] = useState("");
  const [reference, setReference] = useState("");
  const [shippingMethod, setShippingMethod] = useState("");
  const [incoterm, setIncoterm] = useState<Incoterm | null>(null);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { siteId, sites } = useFormSite(workspaceId, site);

  // Filled each time it opens, never while someone is typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    setKind(
      kinds.find((known) => known === defaultKind) ?? kinds[0] ?? "receipt",
    );
    setSite(document?.site?.id ?? defaultSiteId ?? null);
    setToSiteId(document?.toSite?.id ?? null);
    setPurpose(document?.purpose ?? null);
    setPartnerName(document?.partnerName ?? "");
    setReference(document?.reference ?? "");
    setShippingMethod(document?.shippingMethod ?? "");
    setIncoterm((document?.incoterm as Incoterm | null | undefined) ?? null);
    setCarrier(document?.carrier ?? "");
    setTrackingNumber(document?.trackingNumber ?? "");
    setNotes(document?.notes ?? "");
    setError(null);
  }, [open, document?.id]);

  const kind = document?.kind ?? kindChoice;
  const partner = kind === "receipt" || kind === "shipment";
  const travels = kind === "shipment" || (kind === "transfer" && toSiteId);
  // Delivery terms are agreed with a customer, so only shipments carry them.
  const shipment = kind === "shipment";
  // A document made for an order keeps its order's site and purpose.
  const fixed = Boolean(document?.source);
  const purposes: readonly string[] = PURPOSES[kind];
  const pending = create.isPending || update.isPending;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!siteId || pending) return;
    setError(null);
    const head = {
      siteId,
      toSiteId: kind === "transfer" ? toSiteId : null,
      purpose: (purposes.includes(purpose ?? "") ? purpose : null) as Purpose,
      partnerName: partner ? partnerName.trim() || null : null,
      reference: reference.trim() || null,
      shippingMethod: shipment ? shippingMethod.trim() || null : null,
      incoterm: shipment ? incoterm : null,
      carrier: travels ? carrier.trim() || null : null,
      trackingNumber: travels ? trackingNumber.trim() || null : null,
      notes: notes.trim() || null,
    };
    try {
      const saved = document
        ? await update.mutateAsync(
            fixed ? { ...head, siteId: undefined, purpose: undefined } : head,
          )
        : await create.mutateAsync({ ...head, kind: kindChoice, lines: [] });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (caught) {
      setError(
        inventoryErrorText(caught, t("inventory:documents.toast.failed")),
      );
    }
  };

  const textField = (
    name: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    hint?: string,
  ) => (
    <FormField id={id(name)} label={label} hint={hint}>
      <Input
        id={id(name)}
        value={value}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {document
                ? t("inventory:documents.form.editTitle", {
                    number: document.number,
                  })
                : t("inventory:documents.new")}
            </DialogTitle>
            <DialogDescription>
              {document
                ? t("inventory:documents.form.editDescription")
                : t("inventory:documents.form.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {!document && (
              <FormField
                id={id("kind")}
                label={t("inventory:documents.form.kind")}
                hint={
                  {
                    receipt: t("inventory:documents.kindHint.receipt"),
                    shipment: t("inventory:documents.kindHint.shipment"),
                    transfer: t("inventory:documents.kindHint.transfer"),
                    adjustment: t("inventory:documents.kindHint.adjustment"),
                  }[kindChoice]
                }
              >
                <OptionSelect
                  id={id("kind")}
                  value={kindChoice}
                  options={kinds.map((value) => ({
                    value,
                    label: labels.kind[value],
                  }))}
                  onChange={(next) => {
                    if (next) setKind(next as MadeKind);
                    setPurpose(null);
                  }}
                />
              </FormField>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={id("site")}
                label={
                  kind === "transfer"
                    ? t("inventory:documents.form.fromSite")
                    : t("inventory:documents.form.site")
                }
                className={kind === "adjustment" ? "sm:col-span-2" : undefined}
              >
                <SitePicker
                  id={id("site")}
                  workspaceId={workspaceId}
                  value={siteId}
                  disabled={fixed}
                  onChange={(next) => {
                    setSite(next);
                    if (next === toSiteId) setToSiteId(null);
                  }}
                />
              </FormField>
              {kind === "transfer" && (
                <FormField
                  id={id("to-site")}
                  label={t("inventory:documents.form.toSite")}
                >
                  <SitePicker
                    id={id("to-site")}
                    workspaceId={workspaceId}
                    value={toSiteId}
                    noneLabel={t("inventory:documents.form.sameSite")}
                    excludeIds={siteId ? [siteId] : []}
                    disabled={sites.length < 2 && !toSiteId}
                    onChange={setToSiteId}
                  />
                </FormField>
              )}
              {partner && (
                <FormField
                  id={id("purpose")}
                  label={t("inventory:documents.form.purpose")}
                >
                  <OptionSelect
                    id={id("purpose")}
                    value={purposes.includes(purpose ?? "") ? purpose : null}
                    disabled={fixed}
                    noneLabel={t("inventory:documents.form.noPurpose")}
                    options={purposes.map((value) => ({
                      value,
                      label: labels.purpose[value] ?? value,
                    }))}
                    onChange={setPurpose}
                  />
                </FormField>
              )}
              {partner &&
                textField(
                  "partner",
                  kind === "receipt"
                    ? t("inventory:documents.form.partnerFrom")
                    : t("inventory:documents.form.partnerTo"),
                  partnerName,
                  setPartnerName,
                )}
              {partner &&
                textField(
                  "reference",
                  t("inventory:documents.form.reference"),
                  reference,
                  setReference,
                )}
              {shipment &&
                textField(
                  "shipping-method",
                  t("purchasing:shipping.method"),
                  shippingMethod,
                  setShippingMethod,
                )}
              {shipment && (
                <FormField
                  id={id("incoterm")}
                  label={t("purchasing:shipping.incoterm")}
                >
                  <IncotermSelect
                    id={id("incoterm")}
                    value={incoterm}
                    onChange={setIncoterm}
                  />
                </FormField>
              )}
              {travels &&
                textField(
                  "carrier",
                  t("inventory:documents.form.carrier"),
                  carrier,
                  setCarrier,
                )}
              {travels &&
                textField(
                  "tracking",
                  t("inventory:documents.form.tracking"),
                  trackingNumber,
                  setTrackingNumber,
                )}
            </div>
            <FormField
              id={id("notes")}
              label={t("inventory:documents.form.notes")}
            >
              <Textarea
                id={id("notes")}
                value={notes}
                maxLength={4000}
                onChange={(event) => setNotes(event.target.value)}
              />
            </FormField>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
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
              {t("inventory:documents.cancel")}
            </Button>
            <Button type="submit" disabled={!siteId} loading={pending}>
              {document
                ? t("inventory:documents.save")
                : t("inventory:documents.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
