import { useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  ClipboardList,
  FileText,
  Pencil,
  Plus,
  Rocket,
  SearchX,
  Trash2,
  Undo2,
  UserPlus,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CoursePageDraftButton } from "@/components/ai-people/course-page-draft";
import { QuestionDraftsButton } from "@/components/ai-people/question-drafts";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  LoadError,
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { skillLink } from "@/components/people/people-ui";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { QuestionDraft } from "@/fetchers/ai/people";
import type { CourseDetail } from "@/fetchers/training/training";
import { useCourseMutations } from "@/hooks/mutations/training/use-training-mutations";
import { useCourse } from "@/hooks/queries/training/use-training";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { AssignmentsTab } from "./assignments-tab";
import { AddPageDialog, AssignDialog, CourseDialog } from "./course-dialogs";
import { QuizEditor, QuizPreview } from "./quiz-editor";
import { CourseStatusBadge, trainingLink } from "./training-ui";

type Props = { workspaceId: string; courseId: string };
type CourseTab = "content" | "assignments";

/** One course: its pages and quiz, then who it is assigned to. */
export function CoursePage({ workspaceId, courseId }: Props) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="training">
      <PageTitle title={t("training:course.one")} />
      <CourseLoader workspaceId={workspaceId} courseId={courseId} />
    </AppGate>
  );
}

function CourseLoader({ workspaceId, courseId }: Props) {
  const { t } = useTranslation();
  const course = useCourse(workspaceId, courseId);
  const missing =
    course.error instanceof HttpError &&
    (course.error.status === 404 || course.error.status === 403);
  const back = (
    <TopBarBack
      label={t("training:course.back")}
      link={trainingLink(workspaceId, "courses")}
    />
  );
  if (course.data && !missing) {
    return (
      <CourseView workspaceId={workspaceId} course={course.data} back={back} />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("training:title")} back={back} />
      <Layout.Content>
        {course.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("training:course.notFoundTitle")}
            description={t("training:course.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void course.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step = "edit" | "addPage" | "assign" | "delete";

function CourseView({
  workspaceId,
  course,
  back,
}: {
  workspaceId: string;
  course: CourseDetail;
  back: React.ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    canUpdateTraining,
    canDeleteTraining,
    canAssignTraining,
    canReadSkills,
  } = useWorkspacePermission();
  const edits = canUpdateTraining() && course.status !== "archived";
  const assigns = canAssignTraining();
  const { status, update, remove } = useCourseMutations(workspaceId, course.id);
  const [tab, setTab] = useState<CourseTab>("content");
  const [step, setStep] = useState<Step | null>(null);
  const [editingQuiz, setEditingQuiz] = useState(false);
  const [approved, setApproved] = useState<QuestionDraft[]>([]);
  const hasPages = course.pages.some((page) => !page.missing);
  const close = () => setStep(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("training:failed")));
  const setStatus = (next: CourseDetail["status"], done: string) =>
    status.mutate(next, {
      onSuccess: () => toast.success(done),
      onError: failed,
    });
  const removePage = (pageId: string) =>
    update.mutate(
      { pageIds: course.pages.map((p) => p.id).filter((id) => id !== pageId) },
      {
        onSuccess: () => toast.success(t("training:pages.removed")),
        onError: failed,
      },
    );

  const more: RecordPageAction[] = [];
  if (edits) {
    more.push({
      id: "edit",
      label: t("training:course.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    });
  }
  if (canUpdateTraining()) {
    if (course.status === "active") {
      if (course.assignments === 0) {
        more.push({
          id: "draft",
          label: t("training:course.toDraft"),
          icon: Undo2,
          onSelect: () => setStatus("draft", t("training:course.drafted")),
        });
      }
      more.push({
        id: "archive",
        label: t("training:course.archive"),
        icon: Archive,
        onSelect: () => setStatus("archived", t("training:course.archived")),
      });
    } else if (course.status === "archived") {
      more.push({
        id: "restore",
        label: t("training:course.restore"),
        icon: ArchiveRestore,
        onSelect: () => setStatus("active", t("training:course.restored")),
      });
    }
  }
  if (canDeleteTraining()) {
    more.push({
      id: "delete",
      label: t("training:course.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    });
  }

  const primary =
    course.status === "draft" && canUpdateTraining() ? (
      <RecordPrimaryAction
        icon={Rocket}
        label={t("training:course.publish")}
        loading={status.isPending}
        onClick={() => setStatus("active", t("training:course.published"))}
      />
    ) : course.status === "active" && assigns ? (
      <RecordPrimaryAction
        icon={UserPlus}
        label={t("training:assign.action")}
        onClick={() => setStep("assign")}
      />
    ) : null;

  return (
    <>
      <RecordPageShell
        title={course.title}
        place={t("training:title")}
        back={back}
        status={<CourseStatusBadge status={course.status} />}
        meta={course.description && <span>{course.description}</span>}
        primaryAction={primary}
        moreActions={more}
        tabs={[
          {
            value: "content",
            label: t("training:course.tabs.content"),
            icon: FileText,
          },
          {
            value: "assignments",
            label: t("training:course.tabs.assignments"),
            icon: ClipboardList,
            badge:
              course.assignments > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {course.assignments}
                </span>
              ) : undefined,
          },
        ]}
        tab={tab}
        onTabChange={(next) => setTab(next as CourseTab)}
        properties={
          <PropertyPanel title={t("training:course.about")}>
            <PropertyRow label={t("training:fields.passMark")}>
              {course.passMark}
            </PropertyRow>
            <PropertyRow label={t("training:fields.maxAttempts")}>
              {course.maxAttempts
                ? t("training:tries.max", { count: course.maxAttempts })
                : t("training:tries.unlimited")}
            </PropertyRow>
            <PropertyRow label={t("training:fields.minutes")}>
              {course.estimatedMinutes
                ? t("training:minutes", { count: course.estimatedMinutes })
                : "—"}
            </PropertyRow>
            <PropertyRow label={t("training:fields.grantSkill")}>
              {course.grantSkillId && course.grantSkillName
                ? canReadSkills()
                  ? skillLink(
                      workspaceId,
                      course.grantSkillId,
                      course.grantSkillName,
                    )
                  : course.grantSkillName
                : t("training:course.noSkill")}
            </PropertyRow>
            {course.grantSkillId && (
              <PropertyRow label={t("training:fields.validDays")}>
                {course.skillValidDays ?? t("training:course.skillRule")}
              </PropertyRow>
            )}
          </PropertyPanel>
        }
      >
        {tab === "assignments" && (
          <AssignmentsTab
            workspaceId={workspaceId}
            course={course}
            onAssign={
              course.status === "active" && assigns
                ? () => setStep("assign")
                : undefined
            }
          />
        )}
        {/* Kept while the other tab shows, so an unsaved quiz is not lost. */}
        {(tab === "content" || editingQuiz) && (
          <div
            hidden={tab !== "content"}
            className={cn(
              "flex min-w-0 flex-col gap-8",
              tab !== "content" && "hidden",
            )}
          >
            <RecordSection
              id="course-pages"
              title={t("training:pages.title")}
              actions={
                edits && (
                  <>
                    <CoursePageDraftButton
                      workspaceId={workspaceId}
                      course={course}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setStep("addPage")}
                    >
                      <Plus aria-hidden />
                      {t("training:pages.add")}
                    </Button>
                  </>
                )
              }
            >
              {course.pages.length === 0 ? (
                <SectionEmpty>{t("training:pages.none")}</SectionEmpty>
              ) : (
                <SectionList>
                  {course.pages.map((page, index) => (
                    <li key={page.id}>
                      <ListRowStatic
                        title={`${index + 1}. ${
                          page.missing
                            ? t("training:pages.unavailable")
                            : page.title || t("training:pages.untitled")
                        }`}
                        meta={
                          (page.missing ||
                            page.restricted ||
                            page.controlled) && (
                            <MetaLine
                              parts={[
                                page.missing
                                  ? t("training:pages.unavailableHint")
                                  : page.restricted
                                    ? t("training:pages.restrictedHint")
                                    : null,
                                !page.missing && page.controlled
                                  ? t("training:pages.controlled", {
                                      number: page.controlled.number,
                                      revision: page.controlled.revision,
                                    })
                                  : null,
                              ]}
                            />
                          )
                        }
                        muted={page.missing}
                        actions={
                          edits && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("training:pages.remove")}
                              title={t("training:pages.remove")}
                              disabled={update.isPending}
                              onClick={() => removePage(page.id)}
                            >
                              <X aria-hidden />
                            </Button>
                          )
                        }
                      />
                    </li>
                  ))}
                </SectionList>
              )}
            </RecordSection>
            <RecordSection
              id="course-quiz"
              title={t("training:quiz.title")}
              actions={
                edits &&
                !editingQuiz && (
                  <>
                    <QuestionDraftsButton
                      workspaceId={workspaceId}
                      courseId={course.id}
                      hasPages={hasPages}
                      onApprove={(questions) => {
                        setApproved(questions);
                        setEditingQuiz(true);
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditingQuiz(true)}
                    >
                      <Pencil aria-hidden />
                      {course.questions.length
                        ? t("training:quiz.edit")
                        : t("training:quiz.add")}
                    </Button>
                  </>
                )
              }
            >
              {editingQuiz ? (
                <QuizEditor
                  workspaceId={workspaceId}
                  courseId={course.id}
                  questions={course.questions}
                  approved={approved}
                  hasPages={hasPages}
                  onDone={() => {
                    setEditingQuiz(false);
                    setApproved([]);
                  }}
                />
              ) : course.questions.length === 0 ? (
                <SectionEmpty>{t("training:quiz.none")}</SectionEmpty>
              ) : (
                <QuizPreview questions={course.questions} />
              )}
            </RecordSection>
          </div>
        )}
      </RecordPageShell>

      {step === "edit" && (
        <CourseDialog
          workspaceId={workspaceId}
          course={course}
          onClose={close}
        />
      )}
      {step === "addPage" && (
        <AddPageDialog
          workspaceId={workspaceId}
          course={course}
          onClose={close}
        />
      )}
      {step === "assign" && (
        <AssignDialog
          workspaceId={workspaceId}
          courseId={course.id}
          onAssigned={() => setTab("assignments")}
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={course.title}
        description={t("training:course.deleteDescription")}
        open={step === "delete"}
        onOpenChange={(open) => !open && close()}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("training:course.deleted"));
              void navigate({
                to: "/dashboard/workspace/$workspaceId/training",
                params: { workspaceId },
                search: { tab: "courses" },
              });
            },
            onError: (caught) => {
              close();
              failed(caught);
            },
          })
        }
      />
    </>
  );
}
