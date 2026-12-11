import { Delete } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const pattern = (decimals: number) =>
  decimals === 0
    ? /^\d{0,12}$/
    : new RegExp(`^\\d{0,12}(\\.\\d{0,${decimals}})?$`);

/** The text after one pad key, or null when the key does nothing. */
export function pressPadKey(
  value: string,
  key: string,
  decimals: number,
): string | null {
  if (key === "back") return value ? value.slice(0, -1) : null;
  const next =
    key === "."
      ? `${value || "0"}.`
      : // "05" is a typing slip, not a number.
        value === "0"
        ? key
        : value + key;
  return next !== value && pattern(decimals).test(next) ? next : null;
}

/**
 * A ref for what has just opened under the scan field: scrolls until its
 * last button is on the screen, so no glove has to look for it.
 */
export function showWhole(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: "nearest" });
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/**
 * A quantity typed with gloves on: large keys on the page itself, so the
 * phone's own keyboard never covers the screen. A real keyboard works too.
 */
export function QuantityPad({
  id,
  value,
  onChange,
  decimals,
  unit,
  label,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  decimals: number;
  unit: string;
  label: string;
  invalid?: boolean;
}) {
  const { t } = useTranslation();
  const press = (key: string) => {
    const next = pressPadKey(value, key, decimals);
    if (next !== null) onChange(next);
  };
  const key = (name: string, text: React.ReactNode, aria?: string) => (
    <Button
      key={name}
      type="button"
      variant="outline"
      className="h-14 text-xl tabular-nums sm:h-14 sm:text-xl"
      aria-label={aria}
      onClick={() => press(name)}
    >
      {text}
    </Button>
  );
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-medium text-base">
        {label}
      </label>
      <span className="relative block">
        <Input
          id={id}
          type="text"
          // The pad below is the keyboard; a hardware one still types here.
          inputMode="none"
          autoComplete="off"
          value={value}
          aria-invalid={invalid || undefined}
          onChange={(event) => {
            const next = event.target.value.replace(",", ".").trim();
            if (pattern(decimals).test(next)) onChange(next);
          }}
          className="h-16 text-3xl sm:text-3xl [&_[data-slot=input]]:h-full [&_[data-slot=input]]:pe-20 [&_[data-slot=input]]:font-semibold [&_[data-slot=input]]:tabular-nums sm:[&_[data-slot=input]]:h-full"
        />
        <span
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute end-4 top-1/2 max-w-16 truncate text-lg text-muted-foreground"
        >
          {unit}
        </span>
      </span>
      <div className="grid grid-cols-3 gap-2">
        {DIGITS.map((digit) => key(digit, digit))}
        {decimals > 0 ? (
          key(".", ".", t("inventory:scan.pad.point"))
        ) : (
          <span aria-hidden />
        )}
        {key("0", "0")}
        {key(
          "back",
          <Delete aria-hidden className="size-6" />,
          t("inventory:scan.pad.back"),
        )}
      </div>
    </div>
  );
}
