import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  GraduationCap,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  CourseStatus,
  QuestionKind,
  TrainingState,
} from "@/fetchers/training/training";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDay } from "@/lib/maintenance/datetime";

export const TRAINING_TABS = ["my", "courses"] as const;
export type TrainingTab = (typeof TRAINING_TABS)[number];

export function isTrainingTab(value: unknown): value is TrainingTab {
  return (
    typeof value === "string" &&
    (TRAINING_TABS as readonly string[]).includes(value)
  );
}

/** The tabs this person may open; the page and the sidebar panel share it. */
export function useTrainingSections() {
  const { t } = useTranslation();
  const { canReadTraining, isCheckingPermissions } = useWorkspacePermission();
  const sections = canReadTraining()
    ? [
        {
          key: "my" as const,
          label: t("training:tabs.my"),
          icon: GraduationCap,
        },
        {
          key: "courses" as const,
          label: t("training:tabs.courses"),
          icon: BookOpen,
        },
      ]
    : [];
  return { sections, isLoading: isCheckingPermissions };
}

export const trainingLink = (workspaceId: string, tab: TrainingTab) => (
  <Link
    to="/dashboard/workspace/$workspaceId/training"
    params={{ workspaceId }}
    search={{ tab }}
  />
);

/** A calendar day in the reader's language. */
export function useDayText() {
  const { i18n } = useTranslation();
  return (day: string | null) => formatDay(day, i18n.language);
}

export function useStatusLabels(): Record<CourseStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("training:status.draft"),
    active: t("training:status.active"),
    archived: t("training:status.archived"),
  };
}

export function useKindLabels(): Record<QuestionKind, string> {
  const { t } = useTranslation();
  return {
    single: t("training:quiz.kinds.single"),
    multiple: t("training:quiz.kinds.multiple"),
    true_false: t("training:quiz.kinds.trueFalse"),
  };
}

export function CourseStatusBadge({ status }: { status: CourseStatus }) {
  const labels = useStatusLabels();
  return (
    <Badge
      variant={
        status === "active"
          ? "success"
          : status === "draft"
            ? "secondary"
            : "outline"
      }
    >
      {labels[status]}
    </Badge>
  );
}

/** Done, overdue, due soon or to do; never colour alone. */
export function StateBadge({
  state,
  dueOn,
  completedOn,
}: {
  state: TrainingState;
  dueOn: string | null;
  completedOn?: string | null;
}) {
  const { t } = useTranslation();
  const day = useDayText();
  if (state === "done") {
    return (
      <Badge variant="success">
        <CircleCheck aria-hidden />
        {completedOn
          ? t("training:state.doneOn", { date: day(completedOn) })
          : t("training:state.done")}
      </Badge>
    );
  }
  if (state === "overdue") {
    return (
      <Badge variant="error">
        <CircleAlert aria-hidden />
        {t("training:state.overdue", { date: day(dueOn) })}
      </Badge>
    );
  }
  if (state === "due_soon") {
    return (
      <Badge variant="warning">
        <CalendarClock aria-hidden />
        {t("training:state.dueSoon", { date: day(dueOn) })}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary">
      {dueOn
        ? t("training:state.dueOn", { date: day(dueOn) })
        : t("training:state.noDue")}
    </Badge>
  );
}

/** "2 of 3 tries left", "No limit on tries". */
export function useTriesText() {
  const { t } = useTranslation();
  return (left: number | null, max: number | null) =>
    left === null || max === null
      ? t("training:tries.unlimited")
      : t("training:tries.left", { count: left, max });
}
