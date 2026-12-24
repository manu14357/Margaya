import { useMutation } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import {
  QualitySection,
  SectionEmpty,
  SectionList,
} from "@/components/quality/quality-ui";
import { Button } from "@/components/ui/button";
import { type FmeaProposal, proposeFmeaRows } from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { AskButton, AskProblem, Basis, Unsure, Working } from "./plant-ui";

/**
 * Ways an item or an operation can fail that the FMEA doesn't list yet. Each
 * one opens in the normal row form, where the team gives the scores: the AI
 * proposes none.
 */
export function FmeaProposals({
  fmeaId,
  taken,
  onTake,
}: {
  fmeaId: string;
  /** The failure modes already in the FMEA. */
  taken: readonly string[];
  onTake: (row: FmeaProposal) => void;
}) {
  const { t } = useTranslation();
  const locale = useAiLocale();
  const { available } = useAiAvailability(null, "quality");
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => proposeFmeaRows(fmeaId, locale),
  });
  if (!available) return null;
  if (ask.isIdle) {
    return (
      <AskButton
        app="quality"
        label={t("ai:plant.fmea.button")}
        onClick={() => ask.mutate()}
      />
    );
  }
  const names = new Set(taken.map((name) => name.trim().toLowerCase()));
  const lines = (row: FmeaProposal): [string, string | null][] => [
    [t("quality:fmea.fields.effect"), row.effect],
    [t("quality:fmea.fields.cause"), row.cause],
    [t("quality:fmea.fields.controls"), row.currentControls],
    [t("quality:fmea.fields.action"), row.recommendedAction],
  ];
  return (
    <QualitySection
      id="fmea-proposals"
      title={t("ai:plant.fmea.title")}
      actions={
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
      }
    >
      <div aria-live="polite" className="min-w-0 space-y-2">
        {ask.isPending ? (
          <Working label={t("ai:plant.reading")} />
        ) : ask.isError ? (
          <AskProblem error={ask.error} />
        ) : ask.data?.rows.length === 0 ? (
          <SectionEmpty>{t("ai:plant.fmea.none")}</SectionEmpty>
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              {t("ai:plant.fmea.hint")}
            </p>
            <SectionList>
              {ask.data?.rows.map((row) => {
                const added = names.has(row.failureMode.trim().toLowerCase());
                return (
                  <li
                    key={`${row.failureMode}-${row.cause}`}
                    className="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="min-w-0 break-words font-medium text-[13px]">
                          {row.failureMode}
                        </p>
                        <Unsure confidence={row.confidence} />
                      </div>
                      <dl className="space-y-0.5">
                        {lines(row).map(
                          ([label, text]) =>
                            text && (
                              <div
                                key={label}
                                className="flex flex-wrap gap-x-1.5 text-sm"
                              >
                                <dt className="text-muted-foreground">
                                  {label}:
                                </dt>
                                <dd className="min-w-0 break-words">{text}</dd>
                              </div>
                            ),
                        )}
                      </dl>
                      <Basis ids={row.basis} />
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="w-fit shrink-0"
                      aria-label={t("ai:plant.fmea.useNamed", {
                        name: row.failureMode,
                      })}
                      disabled={added}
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
    </QualitySection>
  );
}
