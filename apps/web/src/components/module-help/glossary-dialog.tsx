import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  GLOSSARY_CATEGORIES,
  type GlossaryCategory,
  type GlossaryEntry,
  glossaryEntries,
} from "./glossary-terms";

/**
 * The searchable glossary of module words. Search matches a term or its
 * definition (case and accents ignored); a module filter narrows the list.
 */
export function GlossaryDialog({
  open,
  onOpenChange,
  category: initialCategory,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The module to show first; the person can switch to all. */
  category?: GlossaryCategory;
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<GlossaryCategory | null>(
    initialCategory ?? null,
  );

  // Each opening starts from the module it was opened for.
  useEffect(() => {
    if (open) {
      setQuery("");
      setCategory(initialCategory ?? null);
    }
  }, [open, initialCategory]);

  const entries = useMemo<GlossaryEntry[]>(() => glossaryEntries(t), [t]);
  const needle = fold(query.trim());
  // A search looks across every module, so a word is never hidden by the
  // filter the dialog opened with.
  const shown = entries.filter((entry) =>
    needle
      ? fold(`${entry.term} ${entry.definition}`).includes(needle)
      : !category || entry.category === category,
  );
  const categoryLabels: Record<GlossaryCategory, string> = {
    quality: t("glossary:categories.quality"),
    maintenance: t("glossary:categories.maintenance"),
    costing: t("glossary:categories.costing"),
    items: t("glossary:categories.items"),
    inventory: t("glossary:categories.inventory"),
    purchasing: t("glossary:categories.purchasing"),
    lots: t("glossary:categories.lots"),
    production: t("glossary:categories.production"),
    scheduling: t("glossary:categories.scheduling"),
    sales: t("glossary:categories.sales"),
    service: t("glossary:categories.service"),
    people: t("glossary:categories.people"),
    planning: t("glossary:categories.planning"),
    training: t("glossary:categories.training"),
    configurator: t("glossary:categories.configurator"),
  };
  const categoryLabel = (value: GlossaryCategory) => categoryLabels[value];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("glossary:title")}</DialogTitle>
          <DialogDescription>{t("glossary:description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="relative">
            <Search
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("glossary:search")}
              aria-label={t("glossary:search")}
              className="[&_[data-slot=input]]:pl-8"
            />
          </div>
          {!needle && (
            <fieldset className="flex flex-wrap gap-1.5">
              <legend className="sr-only">{t("glossary:title")}</legend>
              <Button
                size="xs"
                variant={category === null ? "secondary" : "ghost"}
                aria-pressed={category === null}
                onClick={() => setCategory(null)}
              >
                {t("glossary:all")}
              </Button>
              {GLOSSARY_CATEGORIES.map((value) => (
                <Button
                  key={value}
                  size="xs"
                  variant={category === value ? "secondary" : "ghost"}
                  aria-pressed={category === value}
                  onClick={() => setCategory(value)}
                >
                  {categoryLabel(value)}
                </Button>
              ))}
            </fieldset>
          )}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("glossary:empty", { query: query.trim() })}
            </p>
          ) : (
            <dl className="divide-y divide-border/70" aria-live="polite">
              {shown.map((entry) => (
                <div key={entry.key} className="py-2.5 first:pt-0">
                  <dt className="flex flex-wrap items-baseline gap-x-2 font-medium text-sm">
                    {entry.term}
                    {(needle || !category) && (
                      <span className="font-normal text-muted-foreground text-xs">
                        {categoryLabel(entry.category)}
                      </span>
                    )}
                  </dt>
                  <dd className="mt-0.5 text-muted-foreground text-sm leading-relaxed">
                    {entry.definition}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}

/** Lower case without accents, for matching. */
function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}
