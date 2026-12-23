import { ArrowRight, CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { PlanOrder, WhatIf } from "@/fetchers/scheduling/schedule";
import { usePlanMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import type { ScheduleFormat } from "./schedule-words";

/** Tries an order first in every queue, and says what that would move. */
export function WhatIfSection({
  workspaceId,
  order,
  format,
}: {
  workspaceId: string;
  order: PlanOrder;
  format: ScheduleFormat;
}) {
  const { t } = useTranslation();
  const { whatIf } = usePlanMutations(workspaceId);
  const result = whatIf.data;
  return (
    <section
      aria-labelledby="schedule-what-if"
      className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 id="schedule-what-if" className="font-medium text-sm">
            {t("scheduling:why.whatIf")}
          </h3>
          <p className="text-muted-foreground text-xs">
            {t("scheduling:why.whatIfHint")}
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          loading={whatIf.isPending}
          onClick={() => whatIf.mutate(order.id)}
        >
          {t("scheduling:why.tryIt")}
        </Button>
      </div>
      <div aria-live="polite" className="text-sm">
        {whatIf.isError && (
          <p className="text-destructive-foreground">
            {errorText(whatIf.error, t("scheduling:why.whatIfFailed"))}
          </p>
        )}
        {result && !whatIf.isPending && (
          <div className="border-border/80 border-t pt-2.5">
            <WhatIfResult
              workspaceId={workspaceId}
              order={{
                id: order.id,
                number: order.number,
                projectId: order.project.id,
              }}
              result={result}
              format={format}
            />
          </div>
        )}
      </div>
    </section>
  );
}

/** What trying the order first would give, and what it would move. */
export function WhatIfResult({
  workspaceId,
  order,
  result,
  format,
}: {
  workspaceId: string;
  order: { id: string; number: string; projectId: string };
  result: WhatIf;
  format: ScheduleFormat;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {result.finish ? (
        <div>
          <p className="font-medium">
            {t("scheduling:why.result", {
              number: order.number,
              date: format.when(result.finish),
            })}
          </p>
          <p className="text-muted-foreground text-xs">
            {[
              result.currentFinish &&
                t("scheduling:why.resultWas", {
                  date: format.when(result.currentFinish),
                }),
              result.dueDate &&
                (result.late
                  ? t("scheduling:why.resultLate", {
                      date: format.day(result.dueDate),
                    })
                  : t("scheduling:why.resultOnTime")),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ) : (
        <p>{t("scheduling:why.resultNone")}</p>
      )}
      {result.displaced.length > 0 ? (
        <div>
          <p className="text-muted-foreground text-xs">
            {t("scheduling:why.displaced", {
              count: result.displaced.length,
            })}
          </p>
          <ul className="mt-1 divide-y divide-border/60">
            {result.displaced.map((moved) => (
              <li
                key={moved.orderId}
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5"
              >
                <span className="font-medium">{moved.number}</span>
                {moved.becomesLate && (
                  <span className="inline-flex items-center gap-1 text-destructive-foreground text-xs">
                    <CircleAlert aria-hidden className="size-3.5" />
                    {t("scheduling:why.becomesLate")}
                  </span>
                )}
                <span className="ms-auto inline-flex items-center gap-1.5 text-muted-foreground text-xs tabular-nums">
                  {moved.from ? format.dayOfInstant(moved.from) : "—"}
                  <ArrowRight aria-hidden className="size-3 rtl:rotate-180" />
                  <span className="text-foreground">
                    {moved.to ? format.dayOfInstant(moved.to) : "—"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        result.hiddenDisplaced === 0 &&
        result.finish && (
          <p className="text-muted-foreground text-xs">
            {t("scheduling:why.displacedNone")}
          </p>
        )
      )}
      {result.hiddenDisplaced > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("scheduling:why.hiddenDisplaced", {
            count: result.hiddenDisplaced,
          })}
        </p>
      )}
      <AiWords
        workspaceId={workspaceId}
        app="scheduling"
        projectId={order.projectId}
        topic={{ kind: "schedule_change", orderId: order.id }}
        label={t("ai:commercial.explain")}
      />
    </div>
  );
}
