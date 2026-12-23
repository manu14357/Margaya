import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  AutomationAction,
  AutomationCondition,
  AutomationTrigger,
} from "@/fetchers/automation-rule/automation-rules";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { getPriorityLabel } from "@/lib/i18n/domain";
import { MultiPicker, SinglePicker } from "./pickers";
import {
  ACKNOWLEDGE_WHEN,
  APPROVAL_OUTCOMES,
  CHANGE_REQUEST_STAGES,
  CREATE_TASK_LINKS,
  fieldFamily,
  isListOp,
  isOrderedFieldType,
  isOrderedOp,
  isRelativeTimeOp,
  NUMBER_OPS,
  PRIORITIES,
  SCHEDULE_HOUR_STEPS,
  SCHEDULE_MINUTE_STEPS,
  SCHEDULE_REPEATS,
  TIME_UNITS,
  WEEKDAYS,
} from "./rule-model";
import type { Option, RuleOptions } from "./use-rule-options";

// Builder controls for the frontline rule parts: field-change, schedule and
// "not started within" triggers, number comparisons on custom fields, and
// the "Create task" action. Plain controls like the rest of the builder.

const K = "settings:automationRules";
/** Picker value for "nothing chosen" where a Select needs a value. */
const NONE = "__none";

type Trigger<T extends AutomationTrigger["type"]> = Extract<
  AutomationTrigger,
  { type: T }
>;

function Hint({ children }: { children: string }) {
  return (
    <span className="w-full text-muted-foreground text-xs">{children}</span>
  );
}

function numberOrUndefined(text: string): number | undefined {
  if (text.trim() === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

export function FieldChangeTriggerFields({
  trigger,
  options,
  disabled,
  onChange,
}: {
  trigger: Trigger<"custom_field_changed">;
  options: RuleOptions;
  disabled?: boolean;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t } = useTranslation();
  const field = options.fields.find((entry) => entry.id === trigger.fieldId);
  const numeric = isOrderedFieldType(field);
  // Dropdowns, multi-selects and people pick the value; a multi-select or
  // people field fires when that element is added.
  const picks: Option[] | null =
    field?.type === "person"
      ? options.people
      : field?.choices
        ? field.choices.map((choice) => ({ id: choice, name: choice }))
        : null;
  const fields: Option[] = [
    { id: NONE, name: t(`${K}.editor.anyField`) },
    ...options.fields,
  ];
  const thresholds: Option[] = [
    { id: NONE, name: t(`${K}.editor.anyValue`) },
    ...NUMBER_OPS.map((op) => ({ id: op, name: t(`${K}.ops.${op}`) })),
  ];
  const set = (patch: Record<string, unknown>) => {
    const next = { ...trigger, ...patch } as Record<string, unknown>;
    for (const key of Object.keys(next)) {
      if (next[key] === undefined) delete next[key];
    }
    onChange(next as AutomationTrigger);
  };

  return (
    <>
      <SinglePicker
        value={trigger.fieldId ?? NONE}
        options={fields}
        label={t(`${K}.conditions.custom_field`)}
        disabled={disabled}
        className="h-8 w-40 text-sm"
        onChange={(fieldId) =>
          set({
            fieldId: fieldId === NONE ? undefined : fieldId,
            crosses: undefined,
          })
        }
      />
      {numeric && (
        <>
          <SinglePicker
            value={trigger.crosses?.op ?? NONE}
            options={thresholds}
            label={t(`${K}.editor.crosses`)}
            disabled={disabled}
            className="h-8 w-40 text-sm"
            onChange={(op) =>
              set({
                crosses:
                  op === NONE
                    ? undefined
                    : { op, value: trigger.crosses?.value ?? 0 },
                to: undefined,
              })
            }
          />
          {trigger.crosses && (
            <Input
              type="number"
              step="any"
              value={String(trigger.crosses.value)}
              disabled={disabled}
              aria-label={t(`${K}.editor.threshold`)}
              className="h-8 w-28 text-sm"
              onChange={(event) =>
                set({
                  crosses: {
                    ...trigger.crosses,
                    value: numberOrUndefined(event.target.value) ?? 0,
                  },
                })
              }
            />
          )}
        </>
      )}
      {!trigger.crosses && picks && (
        <SinglePicker
          value={trigger.to ?? NONE}
          options={[{ id: NONE, name: t(`${K}.editor.newValueAny`) }, ...picks]}
          label={t(`${K}.editor.newValue`)}
          disabled={disabled}
          className="h-8 w-40 text-sm"
          onChange={(to) => set({ to: to === NONE ? undefined : to })}
        />
      )}
      {!trigger.crosses && !picks && (
        <Input
          value={trigger.to ?? ""}
          maxLength={500}
          disabled={disabled}
          placeholder={t(`${K}.editor.newValueAny`)}
          aria-label={t(`${K}.editor.newValue`)}
          className="h-8 w-40 text-sm"
          onChange={(event) => set({ to: event.target.value || undefined })}
        />
      )}
      <Hint>{t(`${K}.editor.fieldChangeHint`)}</Hint>
    </>
  );
}

export function ScheduleTriggerFields({
  trigger,
  disabled,
  onChange,
}: {
  trigger: Trigger<"schedule">;
  disabled?: boolean;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t } = useTranslation();
  const clock = trigger.repeat === "hours" || trigger.repeat === "minutes";
  const repeats: Option[] = SCHEDULE_REPEATS.map((repeat) => ({
    id: repeat,
    name: t(`${K}.schedule.repeat.${repeat}`),
  }));
  const steps: readonly number[] =
    trigger.repeat === "hours" ? SCHEDULE_HOUR_STEPS : SCHEDULE_MINUTE_STEPS;
  const stepOptions: Option[] = steps.map((step) => ({
    id: String(step),
    name:
      trigger.repeat === "hours"
        ? t(`${K}.schedule.everyHours`, { count: step })
        : t(`${K}.schedule.everyMinutes`, { count: step }),
  }));
  const targets: Option[] = [
    { id: "tasks", name: t(`${K}.schedule.target.tasks`) },
    { id: "project", name: t(`${K}.schedule.target.project`) },
  ];
  const days = trigger.days ?? [];
  const replace = (next: Record<string, unknown>) => {
    for (const key of Object.keys(next)) {
      if (next[key] === undefined) delete next[key];
    }
    onChange(next as AutomationTrigger);
  };

  return (
    <>
      <SinglePicker
        value={trigger.repeat}
        options={repeats}
        label={t(`${K}.schedule.repeatLabel`)}
        disabled={disabled}
        className="h-8 w-40 text-sm"
        onChange={(repeat) => {
          const toClock = repeat === "hours" || repeat === "minutes";
          replace({
            type: "schedule",
            repeat,
            timezone: trigger.timezone,
            target: trigger.target,
            ...(toClock
              ? { every: repeat === "hours" ? 1 : 15 }
              : {
                  time: trigger.time ?? "09:00",
                  ...(repeat === "weekly"
                    ? { days: trigger.days?.length ? trigger.days : [1] }
                    : {}),
                }),
          });
        }}
      />
      {clock ? (
        <SinglePicker
          value={String(trigger.every ?? "")}
          options={stepOptions}
          label={t(`${K}.schedule.every`)}
          disabled={disabled}
          className="h-8 w-40 text-sm"
          onChange={(every) => replace({ ...trigger, every: Number(every) })}
        />
      ) : (
        <Input
          type="time"
          value={trigger.time ?? "09:00"}
          disabled={disabled}
          aria-label={t(`${K}.schedule.time`)}
          className="h-8 w-28 text-sm"
          onChange={(event) =>
            replace({ ...trigger, time: event.target.value || "09:00" })
          }
        />
      )}
      {trigger.repeat === "weekly" && (
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="sr-only">{t(`${K}.schedule.days`)}</legend>
          {WEEKDAYS.map((day) => (
            <span key={day} className="flex items-center gap-1 text-xs">
              <Checkbox
                checked={days.includes(day)}
                disabled={disabled}
                aria-label={t(`${K}.schedule.weekday.${day}`)}
                onCheckedChange={(checked) =>
                  replace({
                    ...trigger,
                    days:
                      checked === true
                        ? [...days, day].sort((a, b) => a - b)
                        : days.filter((entry) => entry !== day),
                  })
                }
              />
              <span aria-hidden>{t(`${K}.schedule.weekdayShort.${day}`)}</span>
            </span>
          ))}
        </fieldset>
      )}
      <SinglePicker
        value={trigger.target ?? "tasks"}
        options={targets}
        label={t(`${K}.schedule.targetLabel`)}
        disabled={disabled}
        className="h-8 w-56 text-sm"
        onChange={(target) =>
          replace({
            ...trigger,
            target: target === "tasks" ? undefined : target,
          })
        }
      />
      <Input
        value={trigger.timezone ?? ""}
        maxLength={64}
        disabled={disabled}
        placeholder={t(`${K}.schedule.timezonePlaceholder`)}
        aria-label={t(`${K}.schedule.timezone`)}
        className="h-8 w-44 text-sm"
        onChange={(event) =>
          replace({
            ...trigger,
            timezone: event.target.value.trim() || undefined,
          })
        }
      />
      <Hint>
        {trigger.target === "project"
          ? t(`${K}.schedule.projectHint`)
          : t(`${K}.schedule.tasksHint`)}
      </Hint>
    </>
  );
}

export function NotStartedTriggerFields({
  trigger,
  disabled,
  onChange,
}: {
  trigger: Trigger<"not_started_within">;
  disabled?: boolean;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t } = useTranslation();
  const untils: Option[] = ACKNOWLEDGE_WHEN.map((until) => ({
    id: until,
    name: t(`${K}.escalation.until.${until}`),
  }));
  return (
    <>
      <span className="flex items-center gap-2 text-xs">
        <Input
          type="number"
          min={1}
          max={10_080}
          value={Number.isFinite(trigger.minutes) ? trigger.minutes : ""}
          disabled={disabled}
          aria-label={t(`${K}.escalation.minutes`)}
          className="h-8 w-20 text-sm"
          onChange={(event) =>
            onChange({
              ...trigger,
              minutes: Math.trunc(Number(event.target.value)),
            })
          }
        />
        <span aria-hidden>{t(`${K}.escalation.minutes`)}</span>
      </span>
      <SinglePicker
        value={trigger.until ?? "started"}
        options={untils}
        label={t(`${K}.escalation.untilLabel`)}
        disabled={disabled}
        className="h-8 w-56 text-sm"
        onChange={(until) =>
          onChange({
            type: "not_started_within",
            minutes: trigger.minutes,
            ...(until === "started"
              ? {}
              : { until: until as (typeof ACKNOWLEDGE_WHEN)[number] }),
          })
        }
      />
      <Hint>{t(`${K}.escalation.hint`)}</Hint>
    </>
  );
}

type FieldCondition = Extract<AutomationCondition, { field: "custom_field" }>;

/** The value inputs of a custom field condition, by operator. */
/** A stored date-time (UTC ISO) as a datetime-local input shows it. */
function toLocalInput(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** A datetime-local input's value as a UTC ISO date-time, or undefined. */
function fromLocalInput(text: string): string | undefined {
  if (!text) return undefined;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function CustomFieldValueInputs({
  condition,
  field,
  people,
  changeTrigger,
  disabled,
  onChange,
}: {
  condition: FieldCondition;
  /** The chosen field: its type decides the value inputs. */
  field: RuleOptions["fields"][number] | undefined;
  /** The workspace's people, for people fields. */
  people: readonly Option[];
  /** The rule fires on a field change: offer "before the change". */
  changeTrigger: boolean;
  disabled?: boolean;
  onChange: (condition: AutomationCondition) => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<FieldCondition>) => {
    const next = { ...condition, ...patch } as Record<string, unknown>;
    for (const key of Object.keys(next)) {
      if (next[key] === undefined) delete next[key];
    }
    onChange(next as AutomationCondition);
  };
  const family = fieldFamily(field);
  const ordered = isOrderedOp(condition.op);
  const choices: Option[] =
    field?.type === "person"
      ? [...people]
      : (field?.choices ?? []).map((choice) => ({ id: choice, name: choice }));
  const moment = condition.op === "before" || condition.op === "after";
  const plain =
    condition.op !== "empty" &&
    condition.op !== "not_empty" &&
    !isListOp(condition.op) &&
    !isRelativeTimeOp(condition.op) &&
    !moment;
  return (
    <>
      {plain && (
        <Input
          type={ordered ? "number" : "text"}
          step={ordered ? "any" : undefined}
          value={condition.value ?? ""}
          maxLength={500}
          disabled={disabled}
          aria-label={
            condition.op === "between"
              ? t(`${K}.editor.lowest`)
              : t(`${K}.editor.value`)
          }
          className="h-8 w-28 text-sm"
          onChange={(event) => set({ value: event.target.value })}
        />
      )}
      {condition.op === "between" && (
        <>
          <span className="text-muted-foreground text-xs">
            {t(`${K}.editor.and`)}
          </span>
          <Input
            type="number"
            step="any"
            value={condition.to ?? ""}
            disabled={disabled}
            aria-label={t(`${K}.editor.highest`)}
            className="h-8 w-28 text-sm"
            onChange={(event) => set({ to: event.target.value })}
          />
        </>
      )}
      {moment &&
        (family === "datetime" ? (
          <Input
            type="datetime-local"
            value={toLocalInput(condition.value)}
            disabled={disabled}
            aria-label={t(`${K}.editor.moment`)}
            className="h-8 w-52 text-sm"
            onChange={(event) =>
              set({ value: fromLocalInput(event.target.value) ?? "" })
            }
          />
        ) : (
          <Input
            type="date"
            value={condition.value ?? ""}
            disabled={disabled}
            aria-label={t(`${K}.editor.day`)}
            className="h-8 w-40 text-sm"
            onChange={(event) => set({ value: event.target.value })}
          />
        ))}
      {isListOp(condition.op) && (
        <MultiPicker
          values={condition.values ?? []}
          options={choices}
          label={t(`${K}.editor.values`)}
          disabled={disabled}
          onChange={(values) =>
            set({ values: values.length > 0 ? values : undefined })
          }
        />
      )}
      {isRelativeTimeOp(condition.op) && (
        <>
          <Input
            type="number"
            min={1}
            max={3650}
            step={1}
            value={
              condition.amount === undefined ? "" : String(condition.amount)
            }
            disabled={disabled}
            aria-label={t(`${K}.editor.amount`)}
            className="h-8 w-20 text-sm"
            onChange={(event) => {
              const amount = numberOrUndefined(event.target.value);
              set({
                amount: amount === undefined ? undefined : Math.trunc(amount),
              });
            }}
          />
          <SinglePicker
            value={condition.unit ?? "days"}
            options={(family === "datetime"
              ? TIME_UNITS
              : (["days"] as const)
            ).map((unit) => ({
              id: unit,
              name: t(`${K}.editor.units.${unit}`),
            }))}
            label={t(`${K}.editor.unit`)}
            disabled={disabled}
            className="h-8 w-28 text-sm"
            onChange={(unit) => set({ unit: unit as "hours" | "days" })}
          />
        </>
      )}
      {changeTrigger && (
        <span className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={condition.previous === true}
            disabled={disabled}
            aria-label={t(`${K}.editor.previous`)}
            onCheckedChange={(checked) =>
              set({ previous: checked === true ? true : undefined })
            }
          />
          <span aria-hidden>{t(`${K}.editor.previous`)}</span>
        </span>
      )}
    </>
  );
}

type CreateTask = Extract<AutomationAction, { type: "create_task" }>;

export function CreateTaskFields({
  action,
  projectId,
  options,
  disabled,
  variables,
  onChange,
}: {
  action: CreateTask;
  /** The rule's own project. */
  projectId: string;
  options: RuleOptions;
  disabled?: boolean;
  variables: ReactNode;
  onChange: (action: AutomationAction) => void;
}) {
  const { t } = useTranslation();
  const targetId = action.projectId ?? projectId;
  const { data: targetColumns } = useGetColumns(
    action.projectId ? action.projectId : "",
  );
  const columns: Option[] = (
    action.projectId
      ? ((targetColumns ?? []) as {
          id: string;
          name: string;
          group?: string;
        }[])
      : options.columns
  )
    .filter((column) => column.group !== "triage")
    .map((column) => ({ id: column.id, name: column.name }));
  const projects: Option[] = [
    { id: NONE, name: t(`${K}.createTask.thisProject`) },
    ...(options.projects ?? []).filter((project) => project.id !== projectId),
  ];
  const priorities: Option[] = [
    { id: NONE, name: t(`${K}.createTask.defaultPriority`) },
    ...PRIORITIES.map((priority) => ({
      id: priority,
      name: getPriorityLabel(priority),
    })),
  ];
  const links: Option[] = CREATE_TASK_LINKS.map((link) => ({
    id: link,
    name: t(`${K}.createTask.link.${link}`),
  }));
  const labels: Option[] = options.labels.map((name) => ({ id: name, name }));
  const set = (patch: Partial<CreateTask>) => {
    const next = { ...action, ...patch } as Record<string, unknown>;
    for (const key of Object.keys(next)) {
      if (next[key] === undefined) delete next[key];
    }
    onChange(next as AutomationAction);
  };

  return (
    <div className="grid w-full gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <SinglePicker
          value={action.projectId ?? NONE}
          options={projects}
          label={t(`${K}.createTask.project`)}
          disabled={disabled}
          className="h-8 w-48 text-sm"
          onChange={(next) =>
            set({
              projectId: next === NONE ? undefined : next,
              // Columns and people belong to the project.
              columnId: undefined,
              assigneeIds: undefined,
            })
          }
        />
        <SinglePicker
          value={action.columnId ?? NONE}
          options={[
            { id: NONE, name: t(`${K}.createTask.firstOpenColumn`) },
            ...columns,
          ]}
          label={t(`${K}.editor.column`)}
          disabled={disabled}
          className="h-8 w-44 text-sm"
          onChange={(columnId) =>
            set({ columnId: columnId === NONE ? undefined : columnId })
          }
        />
        <SinglePicker
          value={action.priority ?? NONE}
          options={priorities}
          label={t(`${K}.editor.priority`)}
          disabled={disabled}
          className="h-8 w-36 text-sm"
          onChange={(priority) =>
            set({
              priority:
                priority === NONE
                  ? undefined
                  : (priority as CreateTask["priority"]),
            })
          }
        />
      </div>
      <Input
        value={action.title}
        maxLength={200}
        disabled={disabled}
        placeholder={t(`${K}.createTask.titlePlaceholder`)}
        aria-label={t(`${K}.createTask.title`)}
        className="h-8 text-sm"
        onChange={(event) => set({ title: event.target.value })}
      />
      <Textarea
        value={action.description ?? ""}
        maxLength={5000}
        disabled={disabled}
        placeholder={t(`${K}.createTask.descriptionPlaceholder`)}
        aria-label={t(`${K}.createTask.description`)}
        className="min-h-16 text-sm"
        onChange={(event) =>
          set({ description: event.target.value || undefined })
        }
      />
      {variables}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">
          {t(`${K}.createTask.assignees`)}
        </span>
        <MultiPicker
          values={action.assigneeIds ?? []}
          options={options.people}
          label={t(`${K}.createTask.assignees`)}
          emptyLabel={t(`${K}.createTask.nobody`)}
          disabled={disabled}
          onChange={(assigneeIds) =>
            set({ assigneeIds: assigneeIds.length ? assigneeIds : undefined })
          }
        />
        <span className="text-muted-foreground text-xs">
          {t(`${K}.editor.labels`)}
        </span>
        <MultiPicker
          values={action.labels ?? []}
          options={labels}
          label={t(`${K}.editor.labels`)}
          disabled={disabled}
          onChange={(values) =>
            set({ labels: values.length ? values : undefined })
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-2 text-xs">
          <Input
            type="number"
            min={0}
            max={365}
            value={action.dueInDays ?? ""}
            disabled={disabled}
            aria-label={t(`${K}.createTask.dueInDays`)}
            className="h-8 w-20 text-sm"
            onChange={(event) => {
              const days = numberOrUndefined(event.target.value);
              set({
                dueInDays:
                  days === undefined
                    ? undefined
                    : Math.max(0, Math.min(365, Math.trunc(days))),
              });
            }}
          />
          <span aria-hidden>{t(`${K}.createTask.dueInDays`)}</span>
        </span>
        <SinglePicker
          value={action.link ?? "related"}
          options={links}
          label={t(`${K}.createTask.linkLabel`)}
          disabled={disabled}
          className="h-8 w-48 text-sm"
          onChange={(link) =>
            set({
              link:
                link === "related"
                  ? undefined
                  : (link as (typeof CREATE_TASK_LINKS)[number]),
            })
          }
        />
      </div>
      {targetId !== projectId && <Hint>{t(`${K}.createTask.otherHint`)}</Hint>}
    </div>
  );
}

export function ApprovalTriggerFields({
  trigger,
  disabled,
  onChange,
}: {
  trigger: Trigger<"approval_resolved">;
  disabled?: boolean;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t } = useTranslation();
  const outcomes: Option[] = APPROVAL_OUTCOMES.map((outcome) => ({
    id: outcome,
    name: t(`${K}.approval.${outcome}`),
  }));
  return (
    <MultiPicker
      values={trigger.outcomes ?? []}
      options={outcomes}
      label={t(`${K}.approval.label`)}
      emptyLabel={t(`${K}.approval.any`)}
      disabled={disabled}
      onChange={(values) =>
        onChange(
          values.length > 0
            ? {
                type: "approval_resolved",
                outcomes: values as (typeof APPROVAL_OUTCOMES)[number][],
              }
            : { type: "approval_resolved" },
        )
      }
    />
  );
}

export function ChangeRequestStageTriggerFields({
  trigger,
  disabled,
  onChange,
}: {
  trigger: Trigger<"change_request_stage_changed">;
  disabled?: boolean;
  onChange: (trigger: AutomationTrigger) => void;
}) {
  const { t } = useTranslation();
  const names: Record<(typeof CHANGE_REQUEST_STAGES)[number], string> = {
    draft: t("changeRequests:stages.draft"),
    in_review: t("changeRequests:stages.in_review"),
    approved: t("changeRequests:stages.approved"),
    released: t("changeRequests:stages.released"),
    cancelled: t("changeRequests:stages.cancelled"),
  };
  const stages: Option[] = CHANGE_REQUEST_STAGES.map((stage) => ({
    id: stage,
    name: names[stage],
  }));
  return (
    <MultiPicker
      values={trigger.stages ?? []}
      options={stages}
      label={t(`${K}.changeRequestStage.label`)}
      emptyLabel={t(`${K}.changeRequestStage.any`)}
      disabled={disabled}
      onChange={(values) =>
        onChange(
          values.length > 0
            ? {
                type: "change_request_stage_changed",
                stages: values as (typeof CHANGE_REQUEST_STAGES)[number][],
              }
            : { type: "change_request_stage_changed" },
        )
      }
    />
  );
}
