import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { type TaxSide, usableTaxCodes } from "@/fetchers/finance/tax-codes";
import { useTaxCodes } from "@/hooks/queries/finance/use-tax-codes";

/**
 * A line's tax code. Left out altogether in a workspace that set up no codes
 * for this side, so a line stays as light as it was.
 */
export function TaxCodeField({
  id,
  workspaceId,
  side,
  value,
  onChange,
  enabled = true,
}: {
  id: string;
  workspaceId: string;
  side: TaxSide;
  value: string | null;
  onChange: (taxCodeId: string | null) => void;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const codes = useTaxCodes(workspaceId, enabled);
  const offered = usableTaxCodes(codes.data, side);
  const current = codes.data?.find((row) => row.id === value);
  if (offered.length === 0 && !current) return null;
  // One turned off since stays shown on the line that has it.
  const options =
    current && !offered.includes(current) ? [...offered, current] : offered;
  return (
    <FormField
      id={id}
      label={t("sales:taxCodes.field")}
      hint={
        value
          ? undefined
          : side === "sales"
            ? t("sales:taxCodes.salesNoneHint")
            : undefined
      }
    >
      <OptionSelect
        id={id}
        value={value}
        noneLabel={
          side === "sales"
            ? t("sales:taxCodes.documentTax")
            : t("sales:taxCodes.noCode")
        }
        options={options.map((row) => ({
          value: row.id,
          label: t("sales:taxCodes.option", {
            code: row.code,
            rate: trimZeros(row.ratePercent),
          }),
        }))}
        onChange={onChange}
      />
    </FormField>
  );
}
