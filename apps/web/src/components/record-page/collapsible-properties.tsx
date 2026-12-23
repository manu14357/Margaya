import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/**
 * A record's properties. Beside the content they are always shown. Above it,
 * on a narrow screen, they start folded: a long list of facts would push
 * what people came to do off the screen.
 */
export function CollapsibleProperties({
  within = "viewport",
  startOpen = false,
  children,
}: {
  /** What the page's own two-column breakpoint looks at. */
  within?: "viewport" | "record";
  /** For records whose facts are what people come for, such as a person. */
  startOpen?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const byRecord = within === "record";
  return (
    <>
      <Button
        variant="outline"
        className={cn(
          "w-full justify-between pointer-coarse:min-h-11",
          byRecord ? "@4xl/record:hidden" : "lg:hidden",
        )}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {t("records:page.properties")}
        <ChevronDown
          aria-hidden
          className={cn("transition-transform", open && "rotate-180")}
        />
      </Button>
      <div
        id={id}
        className={cn(
          open ? "mt-3" : "hidden",
          byRecord ? "@4xl/record:mt-0 @4xl/record:block" : "lg:mt-0 lg:block",
        )}
      >
        {children}
      </div>
    </>
  );
}
