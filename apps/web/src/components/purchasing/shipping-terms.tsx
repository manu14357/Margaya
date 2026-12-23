import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import type { SupplierDetail } from "@/fetchers/purchasing/suppliers";

// Shipping method, delivery terms and carrier, shared by suppliers,
// customers and purchase orders. The delivery terms are standard codes,
// shown as they are.

export type Incoterm = NonNullable<SupplierDetail["incoterm"]>;

export const INCOTERMS: readonly Incoterm[] = [
  "EXW",
  "FCA",
  "FAS",
  "FOB",
  "CFR",
  "CIF",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
];

const isIncoterm = (value: string | null): value is Incoterm =>
  INCOTERMS.includes(value as Incoterm);

export function IncotermSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Incoterm | null;
  onChange: (value: Incoterm | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <OptionSelect
      id={id}
      value={value}
      noneLabel={t("purchasing:shipping.noIncoterm")}
      options={INCOTERMS.map((code) => ({ value: code, label: code }))}
      onChange={(next) => onChange(isIncoterm(next) ? next : null)}
    />
  );
}

/** "Road freight · FCA · North Haulage", or null without any. */
export function shippingLine(terms: {
  shippingMethod: string | null;
  incoterm: string | null;
  carrier: string | null;
}) {
  const parts = [terms.shippingMethod, terms.incoterm, terms.carrier].filter(
    Boolean,
  );
  return parts.length > 0 ? parts.join(" · ") : null;
}
