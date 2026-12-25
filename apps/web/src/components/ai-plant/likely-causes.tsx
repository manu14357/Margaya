import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import {
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { findLikelyCauses } from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { formatWhen } from "@/lib/maintenance/datetime";
import { AskButton, AskProblem, Unsure, Working } from "./plant-ui";

/**
 * What it may be, from the machine's past orders: each cause names the orders
 * it rests on. A cause without one is never shown as more than a guess.
 */
export function LikelyCauses({
  workspaceId,
  orderId,
  projectId,
}: {
  workspaceId: string;
  orderId: string;
  projectId: string;
}) {
  const { t, i18n } = useTranslation();
  const locale = useAiLocale();
  const { available } = useAiAvailability(projectId, "maintenance");
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => findLikelyCauses(orderId, locale),
  });
  if (!available) return null;
  if (ask.isIdle) {
    return (
      <AskButton
        app="maintenance"
        projectId={projectId}
        label={t("ai:plant.causes.button")}
        onClick={() => ask.mutate()}
      />
    );
  }
  const result = ask.data;
  return (
    <RecordSection
      id="order-causes"
      title={t("ai:plant.causes.title")}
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
        ) : !result || result.causes.length === 0 ? (
          <SectionEmpty>
            {result?.checked === 0
              ? t("ai:plant.causes.noHistory")
              : t("ai:plant.causes.none")}
          </SectionEmpty>
        ) : (
          <>
            <SectionList>
              {result.causes.map((cause) => (
                <li key={cause.cause} className="min-w-0 space-y-1 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="min-w-0 break-words font-medium text-[13px]">
                      {cause.cause}
                    </p>
                    <Unsure confidence={cause.confidence} />
                  </div>
                  {cause.check && (
                    <p className="break-words text-sm">
                      <span className="text-muted-foreground">
                        {t("ai:plant.causes.check")}
                      </span>{" "}
                      {cause.check}
                    </p>
                  )}
                  {cause.orders.length > 0 && (
                    <ul className="space-y-0.5 text-muted-foreground text-xs">
                      {cause.orders.map((order) => (
                        <li key={order.id} className="min-w-0 break-words">
                          <Link
                            to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
                            params={{ workspaceId, orderId: order.id }}
                            className="rounded-sm font-mono underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {order.number}
                          </Link>{" "}
                          {`${order.title} · ${formatWhen(order.raisedAt, i18n.language)}`}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </SectionList>
            {result.failures.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("ai:plant.causes.failures", {
                  list: result.failures
                    .map(({ name, count }) => `${name} (${count})`)
                    .join(", "),
                })}
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {t("ai:plant.causes.read", { count: result.checked })}{" "}
              {t("ai:writing.preview.note")}
            </p>
          </>
        )}
      </div>
    </RecordSection>
  );
}
