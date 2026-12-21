import { SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  errorText,
  LoadError,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import {
  type Answers,
  configureQuoteLine,
} from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import {
  useConfiguratorFamilies,
  useQuoteConfigurations,
} from "@/hooks/queries/configurator/use-configurator";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { ConfigurationSummary } from "./configurator-ui";
import { ConfigureDialog } from "./configure-dialog";

type QuoteLike = {
  id: string;
  allowedActions: readonly string[];
  lines: readonly {
    id: string;
    item: { id: string; number: string; name: string } | null;
  }[];
};

/**
 * The quote lines whose item is configurable: their answers, and Configure
 * while the quote is a draft. Nothing shows when no line is configurable.
 */
export function QuoteConfiguredLines({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: QuoteLike;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canReadConfigurator, canUpdateSalesQuotes, isCheckingPermissions } =
    useWorkspacePermission();
  const reads = !isCheckingPermissions && canReadConfigurator();
  const families = useConfiguratorFamilies(workspaceId, reads);
  const configurations = useQuoteConfigurations(workspaceId, quote.id, reads);
  const write = useEngineeringWrite(workspaceId, ["sales"]);
  const preflight = usePreflight();
  const [lineId, setLineId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!reads || families.isPending || configurations.isPending) return null;
  if (families.isError || configurations.isError) {
    const failure = families.error ?? configurations.error;
    if (failure instanceof HttpError && failure.status < 500) return null;
    return (
      <RecordSection id={`${id}-title`} title={t("configurator:quote.title")}>
        <LoadError
          onRetry={() => {
            void families.refetch();
            void configurations.refetch();
          }}
        />
      </RecordSection>
    );
  }
  const configurable = new Set(families.data.map((family) => family.itemId));
  const lines = quote.lines.filter(
    (line) =>
      line.item &&
      (configurable.has(line.item.id) || configurations.data[line.id]),
  );
  if (lines.length === 0) return null;
  const editable =
    quote.allowedActions.includes("edit") && canUpdateSalesQuotes();
  const open = lines.find((line) => line.id === lineId);

  const apply = (answers: Answers) => {
    if (!open) return;
    setError(null);
    void preflight
      .run((acknowledgedWarnings) =>
        write.mutateAsync(
          () =>
            configureQuoteLine(
              workspaceId,
              quote.id,
              open.id,
              answers,
              acknowledgedWarnings,
            ),
          {
            onSuccess: (result) => {
              setLineId(null);
              const priced = (result as { priced: boolean }).priced;
              toast.success(
                priced
                  ? t("configurator:quote.appliedPriced")
                  : t("configurator:quote.applied"),
              );
            },
            onError: (caught) => {
              // The preflight dialog answers its own refusals.
              if (readPreflight(caught)) return;
              setError(errorText(caught, t("configurator:errors.generic")));
            },
          },
        ),
      )
      .catch(() => undefined);
  };

  return (
    <RecordSection id={`${id}-title`} title={t("configurator:quote.title")}>
      <SectionList>
        {lines.map((line) => {
          const configuration = configurations.data[line.id];
          return (
            <li
              key={line.id}
              className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2 text-sm"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate">
                  <span className="font-medium tabular-nums">
                    {line.item?.number}
                  </span>{" "}
                  <span className="text-muted-foreground">
                    {line.item?.name}
                  </span>
                </span>
                {configuration ? (
                  <ConfigurationSummary configuration={configuration} />
                ) : (
                  <span className="text-muted-foreground text-xs">
                    {t("configurator:quote.notConfigured")}
                  </span>
                )}
              </div>
              {editable && line.item && configurable.has(line.item.id) && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setError(null);
                    setLineId(line.id);
                  }}
                >
                  <SlidersHorizontal aria-hidden />
                  {configuration
                    ? t("configurator:quote.change")
                    : t("configurator:quote.configure")}
                </Button>
              )}
            </li>
          );
        })}
      </SectionList>
      {open?.item && (
        <ConfigureDialog
          workspaceId={workspaceId}
          itemId={open.item.id}
          title={t("configurator:quote.dialogTitle", { name: open.item.name })}
          description={t("configurator:quote.dialogDescription")}
          current={configurations.data[open.id] ?? null}
          open
          onOpenChange={(next) => !next && setLineId(null)}
          onApply={apply}
          pending={write.isPending || preflight.pending}
          error={error}
        />
      )}
      <PreflightDialog {...preflight.dialogProps} />
    </RecordSection>
  );
}
