import { useMutation } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { useInspectionLabels } from "@/components/quality/inspection/inspection-labels";
import { SectionEmpty, SectionList } from "@/components/quality/quality-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type CharacteristicProposal,
  proposeCharacteristics,
} from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { formatNumber } from "@/lib/format";
import {
  AskButton,
  AskProblem,
  Basis,
  CheckThis,
  Unsure,
  Working,
} from "./plant-ui";

/**
 * What else a plan could check, from the item, its routing, past NCRs and
 * its FMEA. "Add" puts one into the open editor; it counts when the person
 * saves the plan like any other change.
 */
export function CharacteristicProposals({
  planId,
  current,
  full,
  onTake,
}: {
  planId: string;
  /** Names in the editor now, saved or not. */
  current: readonly string[];
  full: boolean;
  onTake: (row: CharacteristicProposal) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useInspectionLabels();
  const locale = useAiLocale();
  const { available } = useAiAvailability(null, "quality");
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () =>
      proposeCharacteristics(planId, {
        current: current.filter((name) => name.trim()).slice(0, 100),
        locale,
      }),
  });
  if (!available) return null;
  if (ask.isIdle) {
    return (
      <AskButton
        app="quality"
        label={t("ai:plant.characteristics.button")}
        onClick={() => ask.mutate()}
      />
    );
  }
  const names = new Set(current.map((name) => name.trim().toLowerCase()));
  const number = (value: number) =>
    formatNumber(value, { maximumFractionDigits: 6 }, i18n.language);
  const limits = (row: CharacteristicProposal) => {
    const unit = row.unit ?? "";
    const { lowerLimit: lower, upperLimit: upper, nominal } = row;
    return [
      nominal !== null &&
        t("ai:plant.characteristics.nominal", {
          value: `${number(nominal)} ${unit}`.trim(),
        }),
      lower !== null && upper !== null
        ? `${number(lower)} – ${number(upper)} ${unit}`.trim()
        : lower !== null
          ? `≥ ${number(lower)} ${unit}`.trim()
          : upper !== null && `≤ ${number(upper)} ${unit}`.trim(),
      row.choices.join(", "),
      row.method,
      row.gaugeKind,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <section
      aria-label={t("ai:plant.characteristics.title")}
      className="min-w-0 space-y-2 rounded-lg border border-dashed p-3"
    >
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 font-medium text-sm">
          {t("ai:plant.characteristics.title")}
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("ai:plant.close")}
          title={t("ai:plant.close")}
          onClick={() => ask.reset()}
        >
          <X aria-hidden />
        </Button>
      </div>
      <div aria-live="polite" className="min-w-0 space-y-2">
        {ask.isPending ? (
          <Working label={t("ai:plant.reading")} />
        ) : ask.isError ? (
          <AskProblem error={ask.error} />
        ) : ask.data?.characteristics.length === 0 ? (
          <SectionEmpty>{t("ai:plant.characteristics.none")}</SectionEmpty>
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              {t("ai:plant.characteristics.hint")}
            </p>
            <SectionList>
              {ask.data?.characteristics.map((row) => {
                const added = names.has(row.name.trim().toLowerCase());
                return (
                  <li
                    key={row.name}
                    className="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="min-w-0 break-words font-medium text-[13px]">
                          {row.name}
                        </p>
                        <Badge variant="outline">{labels.kind[row.kind]}</Badge>
                        {row.critical && (
                          <Badge variant="warning">
                            {t("quality:plans.fields.critical")}
                          </Badge>
                        )}
                        <Unsure confidence={row.confidence} />
                      </div>
                      {limits(row) && (
                        <p className="break-words text-sm">{limits(row)}</p>
                      )}
                      {row.why && (
                        <p className="break-words text-muted-foreground text-sm">
                          {row.why}
                        </p>
                      )}
                      {row.valueLeftOut && (
                        <CheckThis>{t("ai:plant.valueLeftOut")}</CheckThis>
                      )}
                      <Basis ids={row.basis} />
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="w-fit shrink-0"
                      aria-label={t("ai:plant.characteristics.addNamed", {
                        name: row.name,
                      })}
                      disabled={added || full}
                      onClick={() => onTake(row)}
                    >
                      {added ? <Check aria-hidden /> : <Plus aria-hidden />}
                      {added ? t("ai:plant.addedShort") : t("ai:plant.add")}
                    </Button>
                  </li>
                );
              })}
            </SectionList>
          </>
        )}
      </div>
    </section>
  );
}
