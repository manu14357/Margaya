import { ClipboardX, ListFilter, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import AssigneeAvatarStack from "@/components/task/assignee-avatar-stack";
import { Button } from "@/components/ui/button";
import type { IssueListQuery, IssueSummary } from "@/fetchers/quality/quality";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useIssues, useIssueTypes } from "@/hooks/queries/quality/use-quality";
import {
  type Containment,
  SEVERITIES,
  type Severity,
  SOURCES,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import {
  FilterSelect,
  ListRow,
  ListToolbar,
  ToolbarSearch,
} from "./quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "./quality-states";
import {
  IssueStatusChip,
  isPastDue,
  MetaLine,
  SeverityMark,
} from "./quality-ui";

const ALL = "all";
const SEARCH_DEBOUNCE_MS = 250;
const CONTAINMENTS: Containment[] = ["uncontained", "contained", "not_needed"];
type StatusFilter = "open" | "closed" | typeof ALL;

/** The workspace's NCRs, newest first, with filters and paging. */
export function IssuesTab({
  workspaceId,
  containment: startContainment,
  onCreate,
  onOpen,
}: {
  workspaceId: string;
  /** The containment filter to open with, from a dashboard tile. */
  containment?: Containment;
  /** Opens the "New NCR" dialog; absent without the permission. */
  onCreate?: () => void;
  onOpen: (issueId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [severity, setSeverity] = useState<Severity | typeof ALL>(ALL);
  const [typeId, setTypeId] = useState<string>(ALL);
  const [source, setSource] = useState<Source | typeof ALL>(ALL);
  const [containment, setContainment] = useState<Containment | typeof ALL>(
    startContainment ?? ALL,
  );
  const [projectId, setProjectId] = useState<string>(ALL);
  const [showMore, setShowMore] = useState(false);
  const extraFilters =
    typeId !== ALL ||
    source !== ALL ||
    containment !== ALL ||
    projectId !== ALL;
  const types = useIssueTypes(workspaceId, true);
  const { data: projects } = useGetProjects({ workspaceId });
  const projectList = (projects ?? []) as { id: string; name: string }[];
  const [cursor, setCursor] = useState<string | undefined>();
  const [pages, setPages] = useState<IssueSummary[]>([]);

  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const base = useMemo<IssueListQuery>(
    () => ({
      ...(q ? { q } : {}),
      ...(status !== ALL ? { status } : {}),
      ...(severity !== ALL ? { severity } : {}),
      ...(typeId !== ALL ? { issueTypeId: typeId } : {}),
      ...(source !== ALL ? { source } : {}),
      ...(containment !== ALL ? { containment } : {}),
      ...(projectId !== ALL ? { projectId } : {}),
    }),
    [q, status, severity, typeId, source, containment, projectId],
  );
  // A new filter starts again from the first page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on filter change
  useEffect(() => {
    setCursor(undefined);
    setPages([]);
  }, [base]);
  const issues = useIssues(workspaceId, cursor ? { ...base, cursor } : base);
  // While the next page loads, the previous one is only a placeholder.
  const fresh = issues.isPlaceholderData ? [] : (issues.data?.issues ?? []);
  const rows = cursor ? [...pages, ...fresh] : (issues.data?.issues ?? []);
  const filtered = Boolean(
    q || status !== "open" || severity !== ALL || extraFilters,
  );
  const clearFilters = () => {
    setSearch("");
    setQ("");
    setStatus("open");
    setSeverity(ALL);
    setTypeId(ALL);
    setSource(ALL);
    setContainment(ALL);
    setProjectId(ALL);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("quality:issues.search")}
        />
        <FilterSelect
          label={t("quality:issues.statusFilter")}
          value={status}
          onChange={setStatus}
          options={[
            { value: "open", label: t("quality:issues.statusOpen") },
            { value: "closed", label: t("quality:issues.statusClosed") },
            { value: ALL, label: t("quality:issues.statusAll") },
          ]}
        />
        <FilterSelect<Severity | typeof ALL>
          label={t("quality:issues.severityFilter")}
          value={severity}
          onChange={setSeverity}
          options={[
            { value: ALL, label: t("quality:issues.severityAll") },
            ...SEVERITIES.map((value) => ({
              value,
              label: labels.severity[value],
            })),
          ]}
        />
        {showMore || extraFilters ? (
          <>
            <FilterSelect
              label={t("quality:issues.typeFilter")}
              value={typeId}
              onChange={setTypeId}
              options={[
                { value: ALL, label: t("quality:issues.typeAll") },
                ...(types.data?.types ?? []).map((type) => ({
                  value: type.id,
                  label: type.name,
                })),
              ]}
            />
            <FilterSelect<Source | typeof ALL>
              label={t("quality:issues.sourceFilter")}
              value={source}
              onChange={setSource}
              options={[
                { value: ALL, label: t("quality:issues.sourceAll") },
                ...SOURCES.map((value) => ({
                  value,
                  label: labels.source[value],
                })),
              ]}
            />
            <FilterSelect<Containment | typeof ALL>
              label={t("quality:issues.containmentFilter")}
              value={containment}
              onChange={setContainment}
              options={[
                { value: ALL, label: t("quality:issues.containmentAll") },
                ...CONTAINMENTS.map((value) => ({
                  value,
                  label: labels.containment[value],
                })),
              ]}
            />
            <FilterSelect
              label={t("quality:issues.projectFilter")}
              value={projectId}
              onChange={setProjectId}
              options={[
                { value: ALL, label: t("quality:issues.projectAll") },
                ...projectList.map((project) => ({
                  value: project.id,
                  label: project.name,
                })),
              ]}
            />
          </>
        ) : (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1 text-muted-foreground"
            onClick={() => setShowMore(true)}
          >
            <ListFilter aria-hidden className="size-3.5" />
            {t("quality:list.moreFilters")}
          </Button>
        )}
        <ExportCsvButton
          className="ms-auto"
          workspaceId={workspaceId}
          recordType="quality_issue"
          query={base}
        />
      </ListToolbar>

      {issues.isPending && !cursor ? (
        <QualityRowsSkeleton />
      ) : issues.isError && rows.length === 0 ? (
        <QualityLoadError onRetry={() => void issues.refetch()} />
      ) : rows.length === 0 ? (
        <QualityEmpty
          icon={<ClipboardX aria-hidden />}
          title={
            filtered
              ? t("quality:issues.emptyFilteredTitle")
              : t("quality:issues.emptyTitle")
          }
          description={
            filtered
              ? t("quality:issues.emptyFilteredDescription")
              : t("quality:issues.emptyDescription")
          }
          action={
            filtered ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t("quality:list.clearFilters")}
              </Button>
            ) : onCreate ? (
              <Button size="sm" onClick={onCreate}>
                <Plus aria-hidden />
                {t("quality:issues.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul aria-label={t("quality:tabs.issues")}>
          {rows.map((issue) => (
            <li key={issue.id}>
              <ListRow
                onClick={() => onOpen(issue.id)}
                number={issue.number}
                title={issue.task.title}
                meta={
                  <>
                    <IssueStatusChip closed={Boolean(issue.closedAt)} />
                    <SeverityMark severity={issue.severity} />
                    <MetaLine
                      parts={[
                        issue.containment === "uncontained" ? (
                          <span
                            key="containment"
                            className="text-warning-foreground"
                          >
                            {labels.containment.uncontained}
                          </span>
                        ) : null,
                        issue.lines.pending > 0
                          ? t("quality:issues.pendingLines", {
                              count: issue.lines.pending,
                            })
                          : null,
                        issue.source !== "internal"
                          ? labels.source[issue.source]
                          : null,
                        issue.issueType?.name,
                        <IssueDate
                          key="date"
                          issue={issue}
                          locale={i18n.language}
                        />,
                      ]}
                    />
                    <AssigneeAvatarStack
                      assignees={issue.task.assignees}
                      size="sm"
                      max={2}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ul>
      )}
      {issues.data?.nextCursor && (
        <div className="flex justify-center p-3">
          <Button
            variant="outline"
            size="sm"
            loading={issues.isFetching}
            onClick={() => {
              setPages(rows);
              setCursor(issues.data?.nextCursor ?? undefined);
            }}
          >
            {t("quality:issues.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** When an open NCR is due (or since when it is late), else when it opened. */
function IssueDate({ issue, locale }: { issue: IssueSummary; locale: string }) {
  const { t } = useTranslation();
  const due = issue.closedAt ? null : issue.task.dueDate;
  if (!due) {
    return (
      <time dateTime={String(issue.createdAt)} className="tabular-nums">
        {shortDate(issue.createdAt, locale)}
      </time>
    );
  }
  const date = shortDate(due, locale);
  return isPastDue(due) ? (
    <span className="font-medium text-destructive-foreground tabular-nums">
      {t("quality:issues.lateSince", { date })}
    </span>
  ) : (
    <span className="tabular-nums">{t("quality:issues.dueOn", { date })}</span>
  );
}
