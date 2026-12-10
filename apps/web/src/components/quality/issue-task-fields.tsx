import { type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";
import AssigneeAvatarStack from "@/components/task/assignee-avatar-stack";
import SubtaskStatusPopover from "@/components/task/subtask-status-popover";
import TaskAssigneePopover from "@/components/task/task-assignee-popover";
import TaskDueDatePopover from "@/components/task/task-due-date-popover";
import TaskPriorityPopover from "@/components/task/task-priority-popover";
import TaskStatusPopover from "@/components/task/task-status-popover";
import TaskApprovalProperty from "@/components/task-approval/task-approval-property";
import { Button } from "@/components/ui/button";
import type { IssueAction, IssueDetail } from "@/fetchers/quality/quality";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { getColumnIcon } from "@/lib/column";
import { getPriorityLabel, getStatusDisplayLabel } from "@/lib/i18n/domain";
import { getPriorityIcon } from "@/lib/priority";
import {
  embeddedAssignees,
  formatAssigneeSummary,
  type TaskAssignee,
} from "@/lib/task-assignees";
import type Task from "@/types/task";
import { shortDate } from "./quality-states";
import { isPastDue, PropertyRow } from "./quality-ui";

// An NCR's and an action's owner, due date and status live on their tasks.
// These controls change the task where the NCR shows it; the task's own
// permissions apply (the pickers show plain text without them).

/** A value that opens its picker: reads like the plain values around it. */
const VALUE =
  "-ms-1.5 h-auto min-h-7 max-w-full justify-start gap-1.5 px-1.5 font-normal text-sm pointer-coarse:min-h-11";

function ValueButton({
  label,
  text,
  className,
  children,
  ...props
}: {
  label: string;
  text: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button
      // The popover trigger passes its handlers and ref through.
      {...props}
      type="button"
      variant="ghost"
      size="sm"
      className={cn(VALUE, className)}
      aria-label={`${label}: ${text}`}
    >
      {children}
    </Button>
  );
}

function AssigneeValue({ people }: { people: readonly TaskAssignee[] }) {
  const { t } = useTranslation();
  return (
    <>
      <AssigneeAvatarStack assignees={people} size="xs" max={3} decorative />
      <span
        className={cn(
          "truncate",
          people.length === 0 && "text-muted-foreground",
        )}
      >
        {formatAssigneeSummary(people, t)}
      </span>
    </>
  );
}

function StatusValue({
  projectId,
  status,
}: {
  projectId: string;
  status: string;
}) {
  const { data: columns = [] } = useGetColumns(projectId);
  const column = columns.find((entry) => entry.slug === status);
  return (
    <>
      {getColumnIcon(
        status,
        column?.isFinal ?? false,
        column?.icon,
        column?.group,
      )}
      <span className="truncate">
        {getStatusDisplayLabel(status, column?.name)}
      </span>
    </>
  );
}

/** The NCR's own task: owner, due date, status, priority and approval. */
export function IssueTaskProperties({
  workspaceId,
  issue,
}: {
  workspaceId: string;
  issue: IssueDetail;
}) {
  const { t, i18n } = useTranslation();
  const { data, refetch } = useGetTask(issue.task.id);
  // Closing, reopening and other people's changes reach this page as a new
  // NCR, not as a task update, so a moved task is read again.
  const { status, dueDate: issueDueDate } = issue.task;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the values are the trigger
  useEffect(() => {
    void refetch({ cancelRefetch: false });
  }, [refetch, status, issueDueDate]);
  const { canAssignTasks, canUpdateTasks } = useWorkspacePermission();
  const closed = Boolean(issue.closedAt);
  const task = data as Task | undefined;
  // The task is fresher than the NCR: its pickers change it first.
  const people = task ? embeddedAssignees(task) : issue.task.assignees;
  const dueDate = task ? task.dueDate : issue.task.dueDate;
  const priority = task?.priority ?? "no-priority";
  const owner = formatAssigneeSummary(people, t);
  const late = !closed && isPastDue(dueDate);
  const due = (
    <span
      className={cn(
        late && "font-medium text-destructive-foreground",
        !dueDate && "text-muted-foreground",
      )}
    >
      {dueDate ? shortDate(dueDate, i18n.language) : t("quality:fields.noDate")}
    </span>
  );
  // A closed NCR's task is done, and often locked: shown, not changed.
  const editable = Boolean(task) && !closed;

  return (
    <>
      <PropertyRow label={t("quality:fields.assignees")}>
        {editable && canAssignTasks() ? (
          <TaskAssigneePopover task={task as Task} workspaceId={workspaceId}>
            <ValueButton label={t("quality:fields.assignees")} text={owner}>
              <AssigneeValue people={people} />
            </ValueButton>
          </TaskAssigneePopover>
        ) : (
          <AssigneeValue people={people} />
        )}
      </PropertyRow>
      <PropertyRow label={t("quality:fields.dueDate")}>
        {editable && canUpdateTasks() ? (
          <TaskDueDatePopover task={task as Task}>
            <ValueButton
              label={t("quality:fields.dueDate")}
              text={shortDate(dueDate, i18n.language)}
            >
              {due}
            </ValueButton>
          </TaskDueDatePopover>
        ) : (
          due
        )}
      </PropertyRow>
      {task && (
        <>
          <PropertyRow label={t("quality:fields.status")}>
            {/* Closing has its own button and checks; the status only moves
                the open NCR's task along its board. */}
            {editable && canUpdateTasks() ? (
              <TaskStatusPopover task={task}>
                <ValueButton
                  label={t("quality:fields.status")}
                  text={task.status ?? ""}
                >
                  <StatusValue
                    projectId={task.projectId}
                    status={task.status ?? ""}
                  />
                </ValueButton>
              </TaskStatusPopover>
            ) : (
              <StatusValue
                projectId={task.projectId}
                status={task.status ?? ""}
              />
            )}
          </PropertyRow>
          <PropertyRow label={t("quality:fields.priority")}>
            {editable && canUpdateTasks() ? (
              <TaskPriorityPopover task={task}>
                <ValueButton
                  label={t("quality:fields.priority")}
                  text={getPriorityLabel(priority)}
                >
                  {getPriorityIcon(priority)}
                  <span className="truncate">{getPriorityLabel(priority)}</span>
                </ValueButton>
              </TaskPriorityPopover>
            ) : (
              <>
                {getPriorityIcon(priority)}
                {getPriorityLabel(priority)}
              </>
            )}
          </PropertyRow>
          <PropertyRow label={t("approvals:property.label")}>
            <TaskApprovalProperty
              task={task}
              layout="stack"
              projectId={task.projectId}
              workspaceId={workspaceId}
            />
          </PropertyRow>
        </>
      )}
    </>
  );
}

/**
 * The parts of an action the task pickers read and write. They send only
 * the changed field, so the rest of the task is not needed.
 */
function actionAsTask(action: IssueAction): Task {
  return {
    id: action.taskId,
    projectId: action.projectId,
    title: action.title,
    status: action.status,
    dueDate: action.dueDate,
    startDate: null,
    assignees: action.assignees,
    assigneeIds: action.assignees.map((person) => person.id),
    userId: action.assignees[0]?.id ?? null,
  } as unknown as Task;
}

/** An action's status, owner and due date, changed in its row. */
export function ActionTaskFields({
  workspaceId,
  action,
}: {
  workspaceId: string;
  action: IssueAction;
}) {
  const { t, i18n } = useTranslation();
  const task = actionAsTask(action);
  const named = (label: string) => `${action.title}, ${label}`;
  const late = !action.done && !action.cancelled && isPastDue(action.dueDate);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 ps-1.5 text-muted-foreground pointer-coarse:gap-x-3">
      <SubtaskStatusPopover tasks={[task]} projectId={action.projectId}>
        <ValueButton
          label={named(t("quality:fields.status"))}
          text={action.status}
          className="text-xs"
        >
          <StatusValue projectId={action.projectId} status={action.status} />
        </ValueButton>
      </SubtaskStatusPopover>
      <TaskAssigneePopover task={task} workspaceId={workspaceId}>
        <ValueButton
          label={named(t("quality:fields.assignees"))}
          text={formatAssigneeSummary(action.assignees, t)}
          className="text-xs"
        >
          <AssigneeValue people={action.assignees} />
        </ValueButton>
      </TaskAssigneePopover>
      <TaskDueDatePopover task={task}>
        <ValueButton
          label={named(t("quality:fields.dueDate"))}
          text={shortDate(action.dueDate, i18n.language)}
          className="text-xs"
        >
          <span
            className={cn(late && "font-medium text-destructive-foreground")}
          >
            {!action.dueDate
              ? t("quality:fields.noDate")
              : late
                ? t("quality:actions.overdue", {
                    date: shortDate(action.dueDate, i18n.language),
                  })
                : t("quality:actions.due", {
                    date: shortDate(action.dueDate, i18n.language),
                  })}
          </span>
        </ValueButton>
      </TaskDueDatePopover>
    </div>
  );
}
