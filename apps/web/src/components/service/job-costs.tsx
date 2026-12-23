import { useTranslation } from "react-i18next";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Money } from "@/components/purchasing/price";
import { Skeleton } from "@/components/ui/skeleton";
import type { ServiceJob } from "@/fetchers/service/jobs";
import { useJobCosts } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { hoursOf } from "./job-ui";

/**
 * What the job cost: each time entry at the rate it was logged with, and
 * the parts at what they cost when they left stock. Only for cost:read;
 * nobody else asks the API for it.
 */
export function JobCostsSection({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJob;
}) {
  const { canReadCosts } = useWorkspacePermission();
  if (!canReadCosts()) return null;
  return <Costs workspaceId={workspaceId} job={job} />;
}

function Costs({ workspaceId, job }: { workspaceId: string; job: ServiceJob }) {
  const { t } = useTranslation();
  const query = useJobCosts(workspaceId, job.id);
  const { data } = query;
  const lineCost = new Map(data?.lines.map((line) => [line.lineId, line]));
  return (
    <RecordSection id="job-costs" title={t("service:jobs.costs.title")}>
      {query.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : query.isError || !data ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card text-sm">
            <div className="flex items-start justify-between gap-4 px-3 py-2">
              <dt className="min-w-0">
                {t("service:jobs.costs.labour")}
                {data.labour === null ? (
                  <span className="block text-muted-foreground text-xs">
                    {t("service:jobs.costs.costingOff")}
                  </span>
                ) : (
                  data.labour.unpricedSeconds > 0 && (
                    <span className="block text-muted-foreground text-xs">
                      {t("service:jobs.costs.unpriced", {
                        hours: hoursOf(data.labour.unpricedSeconds),
                      })}
                    </span>
                  )
                )}
              </dt>
              <dd className="shrink-0">
                {data.labour === null ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <Money value={data.labour.amount} currency={data.currency} />
                )}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 px-3 py-2">
              <dt className="min-w-0">
                {t("service:jobs.costs.parts")}
                {data.partsWithoutCost > 0 && (
                  <span className="block text-muted-foreground text-xs">
                    {t("service:jobs.costs.withoutCost", {
                      count: data.partsWithoutCost,
                    })}
                  </span>
                )}
              </dt>
              <dd className="shrink-0">
                <Money value={data.parts} currency={data.currency} />
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 bg-muted/40 px-3 py-2 font-semibold">
              <dt>{t("service:jobs.costs.total")}</dt>
              <dd className="shrink-0">
                <Money value={data.total} currency={data.currency} />
              </dd>
            </div>
          </dl>
          {job.used.length === 0 ? (
            <SectionEmpty>{t("service:jobs.costs.noParts")}</SectionEmpty>
          ) : (
            <SectionList>
              {job.used.map((line) => {
                const cost = lineCost.get(line.id);
                return (
                  <li
                    key={line.id}
                    className="flex min-w-0 items-start justify-between gap-4 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 break-words">
                      {line.description}
                      {cost?.unitCost && (
                        <span className="block text-muted-foreground text-xs">
                          {t("service:jobs.costs.each")}{" "}
                          <Money
                            value={cost.unitCost}
                            currency={data.currency}
                            decimals={6}
                          />
                        </span>
                      )}
                    </span>
                    <span className="shrink-0">
                      {cost?.amount ? (
                        <Money value={cost.amount} currency={data.currency} />
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          {t("service:jobs.costs.noCost")}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </SectionList>
          )}
        </div>
      )}
    </RecordSection>
  );
}
