import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, GraduationCap, Plus, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import {
  PageActions,
  PageActionsOutlet,
  PageActionsProvider,
} from "@/components/common/page-actions";
import { ViewTabs } from "@/components/common/view-tabs";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { CourseStatus } from "@/fetchers/training/training";
import {
  useCourses,
  useMyTraining,
} from "@/hooks/queries/training/use-training";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { CourseDialog } from "./course-dialogs";
import {
  CourseStatusBadge,
  StateBadge,
  type TrainingTab,
  useStatusLabels,
  useTrainingSections,
  useTriesText,
} from "./training-ui";

/**
 * The Training app: everybody's own training first, then the courses. The
 * API checks every request again.
 */
export default function TrainingPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: TrainingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="training">
      <PageTitle title={t("training:title")} />
      <PageActionsProvider>
        <TrainingFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function TrainingFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: TrainingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = useTrainingSections();
  const current: TrainingTab = tab ?? "my";
  const openTab = (next: TrainingTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/training",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });
  let body: React.ReactNode;
  if (isLoading) {
    body = <RowsSkeleton />;
  } else if (sections.length === 0) {
    body = (
      <EmptyState
        icon={<GraduationCap aria-hidden />}
        title={t("training:noAccess.title")}
        description={t("training:noAccess.description")}
      />
    );
  } else if (current === "courses") {
    body = (
      <CoursesTab
        workspaceId={workspaceId}
        search={search}
        onSearchChange={(patch) =>
          openTab("courses", patchModuleSearch(search, patch))
        }
      />
    );
  } else {
    body = <MyTrainingTab workspaceId={workspaceId} />;
  }
  const visible = sections.map((section) => section.key);
  const intro = !isLoading && current === visible[0] && (
    <ModuleIntroCard
      module="training"
      workspaceId={workspaceId}
      tabs={visible}
      onOpenTab={(key) => openTab(key as TrainingTab)}
    />
  );

  return (
    <Layout>
      <Layout.TopBar
        title={t("training:title")}
        actions={<PageActionsOutlet />}
      />
      {sections.length > 0 && (
        <ViewTabs
          label={t("training:title")}
          pageTitle={t("training:title")}
          value={current}
          tabs={sections.map(({ key, label, icon }) => ({
            value: key,
            label,
            icon,
            onSelect: () => openTab(key),
          }))}
        />
      )}
      {/* Keyed, so another tab starts at its top. */}
      <div
        key={current}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        data-slot="training-content"
      >
        {intro}
        {body}
      </div>
    </Layout>
  );
}

/** What I have to do, then what I have done. */
function MyTrainingTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const mine = useMyTraining(workspaceId);
  const tries = useTriesText();
  const rows = mine.data?.assignments ?? [];
  const open = rows.filter((row) => row.state !== "done");
  const done = rows.filter((row) => row.state === "done");

  if (mine.isPending) return <RowsSkeleton />;
  if (!mine.data) return <LoadError onRetry={() => void mine.refetch()} />;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<GraduationCap aria-hidden />}
        title={t("training:my.emptyTitle")}
        description={t("training:my.emptyDescription")}
      />
    );
  }
  const row = (one: (typeof rows)[number]) => (
    <li key={one.assignmentId}>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/training/learn/$assignmentId"
            params={{ workspaceId, assignmentId: one.assignmentId }}
          />
        }
        title={one.title}
        muted={one.state === "done"}
        meta={
          <>
            <StateBadge
              state={one.state}
              dueOn={one.dueOn}
              completedOn={one.completedOn}
            />
            <MetaLine
              parts={[
                one.questions > 0
                  ? t("training:my.quiz", { count: one.questions })
                  : t("training:my.readOnly"),
                one.estimatedMinutes
                  ? t("training:minutes", { count: one.estimatedMinutes })
                  : null,
                one.state !== "done" && one.questions > 0
                  ? tries(one.attemptsLeft, one.maxAttempts)
                  : null,
              ]}
            />
          </>
        }
      />
    </li>
  );
  return (
    <div className="flex flex-col">
      {open.length > 0 && (
        <section aria-label={t("training:my.toDo")}>
          <h2 className="px-3 pt-4 pb-2 font-semibold text-sm sm:px-4">
            {t("training:my.toDo")}
          </h2>
          <ListRows label={t("training:my.toDo")}>{open.map(row)}</ListRows>
        </section>
      )}
      {done.length > 0 && (
        <section aria-label={t("training:my.done")}>
          <h2 className="px-3 pt-6 pb-2 font-semibold text-sm sm:px-4">
            {t("training:my.done")}
          </h2>
          <ListRows label={t("training:my.done")}>{done.map(row)}</ListRows>
        </section>
      )}
    </div>
  );
}

const STATUS_FILTERS = ["active", "draft", "archived", "any"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

function CoursesTab({
  workspaceId,
  search,
  onSearchChange,
}: {
  workspaceId: string;
  search: ModuleSearch;
  onSearchChange: (patch: ModuleSearch) => void;
}) {
  const { t } = useTranslation();
  const { canCreateTraining } = useWorkspacePermission();
  const creates = canCreateTraining();
  const [adding, setAdding] = useState(false);
  const statusLabels = useStatusLabels();
  const status: StatusFilter =
    STATUS_FILTERS.find((one) => one === search.status) ?? "active";
  const q = search.q ?? "";
  const [text, setText] = useSearchText(search.q, (next) =>
    onSearchChange({ q: next }),
  );
  const courses = useCourses(workspaceId, {
    ...(status === "any" ? {} : { status: status as CourseStatus }),
    ...(q.trim() ? { q: q.trim() } : {}),
  });
  const rows = courses.data?.courses ?? [];
  const filterLabels: Record<StatusFilter, string> = {
    ...statusLabels,
    any: t("training:status.any"),
  };

  return (
    <>
      <PageActions>
        {creates && (
          <HeaderAction
            icon={Plus}
            label={t("training:courses.new")}
            onClick={() => setAdding(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("training:courses.search")}
        />
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("training:courses.statusLabel")}
          value={[status]}
          onValueChange={([next]) => {
            if (next) onSearchChange({ status: next === "active" ? "" : next });
          }}
        >
          {STATUS_FILTERS.map((one) => (
            <Toggle key={one} value={one} className="px-2 text-xs">
              {filterLabels[one]}
            </Toggle>
          ))}
        </ToggleGroup>
      </ListToolbar>
      {courses.isPending ? (
        <RowsSkeleton />
      ) : !courses.data ? (
        <LoadError onRetry={() => void courses.refetch()} />
      ) : rows.length === 0 && (q.trim() || status !== "active") ? (
        <EmptyState
          icon={<SearchX aria-hidden />}
          title={t("training:courses.noMatchTitle")}
          description={t("training:courses.noMatchDescription")}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<BookOpen aria-hidden />}
          title={t("training:courses.emptyTitle")}
          description={t("training:courses.emptyDescription")}
          action={
            creates ? (
              <HeaderAction
                icon={Plus}
                label={t("training:courses.new")}
                onClick={() => setAdding(true)}
              />
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("training:tabs.courses")}>
          {rows.map((course) => (
            <li key={course.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/training/courses/$courseId"
                    params={{ workspaceId, courseId: course.id }}
                  />
                }
                title={course.title}
                muted={course.status === "archived"}
                meta={
                  <>
                    <CourseStatusBadge status={course.status} />
                    <MetaLine
                      parts={[
                        t("training:courses.pages", { count: course.pages }),
                        t("training:courses.questions", {
                          count: course.questions,
                        }),
                        t("training:courses.assignments", {
                          count: course.assignments,
                        }),
                        course.grantSkillName
                          ? t("training:courses.grants", {
                              name: course.grantSkillName,
                            })
                          : null,
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      )}
      {adding && (
        <CourseDialog
          workspaceId={workspaceId}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
