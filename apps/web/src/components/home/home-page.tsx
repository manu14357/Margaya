import { LayoutDashboard, SlidersHorizontal } from "lucide-react";
import { type ComponentType, lazy, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarCollapsible } from "@/components/common/header/top-bar-overflow";
import Layout from "@/components/common/layout";
import HomeRisksWidget from "@/components/delivery/home-risks-widget";
import MyBriefWidget from "@/components/insight/my-brief-widget";
import { SamplePlantNotice } from "@/components/onboarding/sample-plant-notice";
import PageTitle from "@/components/page-title";
import ProjectUpdatesWidget from "@/components/project-update/project-updates-widget";
import QuickLinksWidget from "@/components/quick-link/quick-links-widget";
import StickiesWidget from "@/components/sticky/stickies-widget";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import useGetHomePreferences from "@/hooks/queries/home/use-get-home-preferences";
import usePlantSummary from "@/hooks/queries/home/use-plant-summary";
import { useWorkspaceKind } from "@/hooks/use-workspace-kind";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import DueTodaySection from "./due-today-section";
import GetStarted from "./get-started";
import HomeFocus from "./home-focus";
import HomeGreeting from "./home-greeting";
import {
  DEFAULT_HOME_WIDGETS,
  type HomeWidgetKey,
  normalizeHomeWidgets,
} from "./home-widgets";
import ManageWidgetsDialog from "./manage-widgets-dialog";
import { hasPlantTiles } from "./plant-dashboard";
import PlantHomeSection from "./plant-home-section";
import PlantWidget from "./plant-widget";
import RecentsWidget from "./recents-widget";

type WidgetProps = {
  workspaceId: string;
  onOpenTask: (taskId: string, projectId: string) => void;
};

// The chart code loads only for people who pinned a report.
const PinnedReportsWidget = lazy(() => import("./pinned-reports-widget"));
// The full task view loads when a task is first opened from home.
const TaskDetailsSheet = lazy(
  () => import("@/components/task/task-details-sheet"),
);

const WIDGET_COMPONENTS: Record<HomeWidgetKey, ComponentType<WidgetProps>> = {
  "quick-links": QuickLinksWidget,
  recents: RecentsWidget,
  stickies: StickiesWidget,
  risks: HomeRisksWidget,
  "my-brief": MyBriefWidget,
  "pinned-reports": PinnedReportsWidget,
  "project-updates": ProjectUpdatesWidget,
  plant: PlantWidget,
};

function WidgetsSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-28 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

type HomePageProps = {
  workspaceId: string;
  taskId?: string;
  projectId?: string;
  onOpenTask: (taskId: string, projectId: string) => void;
  onCloseTask: () => void;
};

/**
 * The workspace landing page, a focused dashboard: the greeting, a strip
 * that jumps to the inbox, your work and stickies, your tasks due today,
 * first steps, then the personal widgets in their saved order.
 */
export default function HomePage({
  workspaceId,
  taskId,
  projectId,
  onOpenTask,
  onCloseTask,
}: HomePageProps) {
  const { t } = useTranslation();
  const [manageOpen, setManageOpen] = useState(false);
  const tasksOff = useWorkspacePermission().cannotReadTasks();
  const { data: preferences, isLoading } = useGetHomePreferences({
    workspaceId,
  });

  // A failed load falls back to the defaults; saving reports its own error.
  const widgets = preferences
    ? normalizeHomeWidgets(preferences.widgets)
    : [...DEFAULT_HOME_WIDGETS];
  // A manufacturing workspace opens on the plant dashboard; its tiles sit
  // at the top, so the Plant widget is not repeated below.
  const { kind } = useWorkspaceKind();
  const plantHome = kind === "manufacturing";
  const enabled = widgets.filter(
    (widget) => widget.enabled && (widget.key !== "plant" || kind === "both"),
  );

  // The Plant widget draws nothing until a plant app is on, so on its own
  // it would leave Home blank instead of showing the empty state.
  const onlyPlant = enabled.length === 1 && enabled[0]?.key === "plant";
  const { data: plantSummary } = usePlantSummary({
    workspaceId,
    enabled: onlyPlant,
  });
  const isEmpty =
    enabled.length === 0 ||
    (onlyPlant && plantSummary !== undefined && !hasPlantTiles(plantSummary));

  const manageLabel = t("home:manageWidgets");

  // The sheet keeps its project while it animates closed.
  const lastProjectId = useRef(projectId);
  if (projectId) lastProjectId.current = projectId;
  const sheetProjectId = projectId ?? lastProjectId.current;

  return (
    <>
      <PageTitle title={t("home:pageTitle")} />
      <Layout>
        <Layout.TopBar
          title={t("home:pageTitle")}
          actions={
            <TopBarCollapsible
              item={{
                id: "manage-widgets",
                label: manageLabel,
                icon: <SlidersHorizontal aria-hidden />,
                onSelect: () => setManageOpen(true),
              }}
            >
              <Button
                variant="outline"
                size="xs"
                className="gap-1"
                onClick={() => setManageOpen(true)}
                aria-label={manageLabel}
                data-tip="home.widgets"
                title={manageLabel}
              >
                <SlidersHorizontal className="size-3" />
                <span className="hidden sm:inline">{manageLabel}</span>
              </Button>
            </TopBarCollapsible>
          }
        />
        <Layout.ContentArea width="wide" className="space-y-6 md:py-6">
          <HomeGreeting />
          <SamplePlantNotice workspaceId={workspaceId} />
          {plantHome ? (
            <PlantHomeSection workspaceId={workspaceId} />
          ) : tasksOff ? null : (
            <HomeFocus workspaceId={workspaceId} />
          )}
          {!tasksOff && (
            <DueTodaySection
              workspaceId={workspaceId}
              onOpenTask={onOpenTask}
            />
          )}
          <GetStarted workspaceId={workspaceId} />
          {isLoading ? (
            <WidgetsSkeleton />
          ) : isEmpty ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LayoutDashboard />
                </EmptyMedia>
                <EmptyTitle>{t("home:empty.title")}</EmptyTitle>
                <EmptyDescription>
                  {t("home:empty.description")}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setManageOpen(true)}>
                  {manageLabel}
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            enabled.map(({ key }) => {
              const Widget = WIDGET_COMPONENTS[key];
              return (
                <Suspense key={key} fallback={null}>
                  <Widget workspaceId={workspaceId} onOpenTask={onOpenTask} />
                </Suspense>
              );
            })
          )}
        </Layout.ContentArea>
      </Layout>

      <ManageWidgetsDialog
        workspaceId={workspaceId}
        widgets={widgets}
        isLoading={isLoading}
        open={manageOpen}
        onOpenChange={setManageOpen}
      />
      {sheetProjectId && (
        <Suspense fallback={null}>
          <TaskDetailsSheet
            taskId={taskId && projectId ? taskId : undefined}
            projectId={sheetProjectId}
            workspaceId={workspaceId}
            onClose={onCloseTask}
          />
        </Suspense>
      )}
    </>
  );
}
