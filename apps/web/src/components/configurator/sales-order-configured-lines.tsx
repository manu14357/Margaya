import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useSalesOrderConfigurations } from "@/hooks/queries/configurator/use-configurator";
import { HttpError } from "@/lib/http-error";
import { ConfigurationSummary } from "./configurator-ui";

type SalesOrderLike = {
  id: string;
  lines: readonly {
    id: string;
    item: { number: string; name: string } | null;
  }[];
};

/**
 * The chosen options of a sales order's lines, as its work orders show
 * them. They come with the quote and are only read here. Nothing shows when
 * no line has any.
 */
export function SalesOrderConfiguredLines({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: SalesOrderLike;
}) {
  const { t } = useTranslation();
  const id = useId();
  const configurations = useSalesOrderConfigurations(workspaceId, order.id);
  const title = t("configurator:order.title");

  if (configurations.isPending) return null;
  if (configurations.isError) {
    const { error } = configurations;
    if (error instanceof HttpError && error.status < 500) return null;
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <LoadError onRetry={() => void configurations.refetch()} />
      </RecordSection>
    );
  }
  const lines = order.lines.flatMap((line) => {
    const configuration = configurations.data[line.id];
    return configuration ? [{ ...line, configuration }] : [];
  });
  if (lines.length === 0) return null;

  return (
    <RecordSection id={`${id}-title`} title={title}>
      <SectionList>
        {lines.map((line) => (
          <li key={line.id} className="flex flex-col gap-1 px-3 py-2 text-sm">
            <span className="truncate">
              <span className="font-medium tabular-nums">
                {line.item?.number}
              </span>{" "}
              <span className="text-muted-foreground">{line.item?.name}</span>
            </span>
            <ConfigurationSummary configuration={line.configuration} />
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}
