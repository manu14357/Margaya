import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { listHandoverShifts, summarizeShift } from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { formatWhen } from "@/lib/maintenance/datetime";
import { ExplanationCard } from "./explanation";
import { AskButton } from "./plant-ui";
import { useAskSignal } from "./use-ask-signal";

const HOURS = [8, 12, 24] as const;
const FIRST = "hours:8";

/** "hours:8" or "shift:<id>" as the request takes it. */
export function handoverSpan(choice: string) {
  const [kind, value = ""] = choice.split(":");
  return kind === "shift" ? { shiftId: value } : { hours: Number(value) };
}

/**
 * What the next shift should know: output, stops, machines down, new quality
 * issues and open requests of the last hours or of one shift. It never names
 * or rates a person, and nobody gets it unless someone passes it on.
 */
export function ShiftHandover({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const locale = useAiLocale();
  const { available } = useAiAvailability(null, "production");
  const [choice, setChoice] = useState(FIRST);
  const signal = useAskSignal();
  const ask = useMutation({
    networkMode: "always",
    mutationFn: (span: string) =>
      summarizeShift(
        workspaceId,
        { ...handoverSpan(span), locale },
        signal.next(),
      ),
  });
  const shifts = useQuery({
    queryKey: ["ai", "plant", workspaceId, "handover-shifts"],
    queryFn: () => listHandoverShifts(workspaceId),
    enabled: available && !ask.isIdle,
    staleTime: 5 * 60_000,
  });
  if (!available) return null;

  const label = t("ai:plant.handover.button");
  if (ask.isIdle) {
    return (
      <AskButton
        app="production"
        label={label}
        onClick={() => ask.mutate(choice)}
      />
    );
  }
  const options = [
    ...HOURS.map((hours) => ({
      value: `hours:${hours}`,
      label: t("ai:plant.handover.lastHours", { count: hours }),
    })),
    ...(shifts.data?.shifts ?? []).map((shift) => ({
      value: `shift:${shift.id}`,
      label: [`${shift.name} ${shift.start}–${shift.end}`, shift.site]
        .filter(Boolean)
        .join(" · "),
    })),
  ];
  return (
    <ExplanationCard
      workspaceId={workspaceId}
      title={t("ai:plant.handover.title")}
      empty={t("ai:plant.handover.quiet")}
      busy={ask.isPending}
      error={ask.error}
      result={ask.data}
      onAgain={() => ask.mutate(choice)}
      onClose={() => {
        signal.stop();
        ask.reset();
      }}
      controls={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <OptionSelect
            size="sm"
            className="w-auto max-w-full"
            label={t("ai:plant.handover.span")}
            value={choice}
            options={options}
            onChange={(next) => {
              if (!next) return;
              setChoice(next);
              ask.mutate(next);
            }}
          />
          {ask.data && !ask.isPending && (
            <span className="text-muted-foreground text-xs">
              {t("ai:plant.handover.period", {
                from: formatWhen(ask.data.from, i18n.language),
                to: formatWhen(ask.data.to, i18n.language),
              })}
            </span>
          )}
        </div>
      }
    />
  );
}
