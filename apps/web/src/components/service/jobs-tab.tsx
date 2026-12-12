import { useNavigate } from "@tanstack/react-router";
import { Plus, SearchX, Wrench } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRows,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { ListPager } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import type { ServiceJobQuery } from "@/fetchers/service/jobs";
import { useJobs } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { JobCreateDialog } from "./job-create-dialog";
import {
  COVERAGES,
  choices,
  JOB_RECORD,
  JOB_STATUSES,
  JobRow,
  useJobLabels,
} from "./job-ui";
import { useServiceJobStatusLabels } from "./status";

const PAGE = 50;
/** Beside the statuses: what is still to do, and what is late. */
const STATUS_FILTERS = ["active", "overdue", ...JOB_STATUSES] as const;
const SORTS = ["-created", "due", "priority", "customer", "number"] as const;

/** The address as the API's filters. "kind" holds the coverage. */
export function jobQuery(search: ModuleSearch): ServiceJobQuery {
  const status = STATUS_FILTERS.find((value) => value === search.status);
  const coverage = COVERAGES.find((value) => value === search.kind);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(coverage ? { coverage } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
    ...(search.userId === "me" ? { personId: "me" } : {}),
  };
}

/** Repairs and visits, found by customer, unit, status or who does them. */
export function JobsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const statusLabels = useServiceJobStatusLabels();
  const labels = useJobLabels();
  const { canCreateServiceJobs, canReadCustomers } = useWorkspacePermission();
  const canCreate = canCreateServiceJobs();
  const filters = jobQuery(search);
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const jobs = useJobs(workspaceId, {
    ...filters,
    sort,
    limit: String(PAGE),
    offset: String((page - 1) * PAGE),
  });
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const [text, setText] = useSearchText(search.q, (q) => change({ q }));
  const [creating, setCreating] = useState(false);

  const rows = jobs.data?.jobs ?? [];
  const filtered = Object.keys(filters).length > 0;
  const clear = () => {
    setText("");
    change({ q: "", status: "", kind: "", customerId: "", userId: "" });
  };
  const statusText: Record<(typeof STATUS_FILTERS)[number], string> = {
    active: t("service:jobs.list.active"),
    overdue: t("service:jobs.list.overdue"),
    ...statusLabels,
  };
  const sortText: Record<(typeof SORTS)[number], string> = {
    "-created": t("service:jobs.list.sort.newest"),
    due: t("service:jobs.list.sort.due"),
    priority: t("service:jobs.list.sort.priority"),
    customer: t("service:jobs.list.sort.customer"),
    number: t("service:jobs.list.sort.number"),
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("service:jobs.actions.create")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType={JOB_RECORD}
              query={filters}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("service:jobs.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:jobs.list.statusLabel")}
          noneLabel={t("service:jobs.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={STATUS_FILTERS.map((value) => ({
            value,
            label: statusText[value],
          }))}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:jobs.fields.coverage")}
          noneLabel={t("service:jobs.list.anyCoverage")}
          value={filters.coverage ?? null}
          onChange={(value) => change({ kind: value ?? "" })}
          options={choices(COVERAGES, labels.coverage)}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:jobs.list.peopleLabel")}
          noneLabel={t("service:jobs.list.anyone")}
          value={search.userId === "me" ? "me" : null}
          onChange={(value) => change({ userId: value ?? "" })}
          options={[{ value: "me", label: t("service:jobs.list.mine") }]}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("service:jobs.fields.customer")}
            noneLabel={t("service:jobs.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) => change({ customerId: customerId ?? "" })}
          />
        )}
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:jobs.list.sortLabel")}
          value={sort}
          onChange={(value) =>
            onSearchChange({ sort: value === "-created" ? "" : (value ?? "") })
          }
          options={SORTS.map((value) => ({ value, label: sortText[value] }))}
        />
      </ListToolbar>

      {jobs.isPending ? (
        <RowsSkeleton />
      ) : jobs.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void jobs.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:jobs.list.noMatchTitle")}
            description={t("service:jobs.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("service:jobs.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Wrench aria-hidden />}
            title={t("service:jobs.list.emptyTitle")}
            description={t("service:jobs.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("service:jobs.actions.create")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("service:tabs.jobs")}>
            {rows.map((job) => (
              <li key={job.id}>
                <JobRow workspaceId={workspaceId} job={job} />
              </li>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={jobs.data?.total ?? 0}
            pageSize={PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canCreate && (
        <JobCreateDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          defaults={
            search.customerId ? { customerId: search.customerId } : undefined
          }
          onCreated={(job) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/service/jobs/$jobId",
              params: { workspaceId, jobId: job.id },
            })
          }
        />
      )}
    </>
  );
}
