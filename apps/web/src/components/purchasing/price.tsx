import { useTranslation } from "react-i18next";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { cn } from "@/lib/cn";
import { currencyDecimals } from "@/lib/costing/money";
import { typedDecimal } from "@/lib/typed-decimal";

// Money on the Purchasing screens. The API sends amounts as decimal strings
// and works every total out itself; these parts only show them and read
// them back, without turning them into floats.

/**
 * "$1,234.50" for the API's "1234.5", in the reader's locale. Unit prices
 * may carry more decimals than the currency: pass `decimals={6}` to show
 * the ones they have.
 */
export function formatAmount(
  value: string,
  currency: string,
  locale: string | undefined,
  decimals?: number,
): string {
  const digits = currencyDecimals(currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: Math.max(digits, decimals ?? digits),
      // A decimal string is read exactly, not as a float.
    }).format(value as unknown as number);
  } catch {
    return `${value} ${currency}`;
  }
}

/** An amount, or a quiet "Hidden" when the API withheld it (null). */
export function Money({
  value,
  currency,
  decimals,
  className,
}: {
  value: string | null;
  currency: string;
  /** Most decimals to show: 6 for a unit price. */
  decimals?: number;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  if (value === null) {
    return (
      <span
        className={cn("text-muted-foreground", className)}
        title={t("purchasing:orders.price.hiddenHint")}
      >
        {t("purchasing:orders.price.hidden")}
      </span>
    );
  }
  return (
    <span className={cn("tabular-nums", className)}>
      {formatAmount(value, currency, i18n.resolvedLanguage, decimals)}
    </span>
  );
}

/**
 * A price field: decimal text with the currency after it. `onChange` gets
 * the text as the API takes it ("2,5" becomes "2.5"); check the server's
 * answer for anything else.
 */
export function PriceInput({
  id,
  value,
  onChange,
  currency,
  disabled,
  invalid,
  label,
  className,
  placeholder,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  currency: string;
  disabled?: boolean;
  invalid?: boolean;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  className?: string;
  placeholder?: string;
}) {
  return (
    <InputGroup className={className}>
      <InputGroupInput
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        maxLength={24}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          const read = typedDecimal(event.target.value);
          if (read !== value) onChange(read);
        }}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{currency}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}
