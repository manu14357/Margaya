import {
  ChevronDown,
  Clock,
  GitBranch,
  Play,
  Plus,
  Trash2,
  Zap,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  MultiPicker,
  SinglePicker,
} from "@/components/project/automation-rules/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  WorkspaceRuleCondition,
  WorkspaceRuleFlow,
  WorkspaceRuleStep,
} from "@/fetchers/workspace-rule/workspace-rules";
import { cn } from "@/lib/cn";
import {
  CONDITION_LABEL_KEYS,
  CONDITION_TYPES,
  conditionComplete,
  flowActions,
  insertStep,
  MAX_FLOW_ACTIONS,
  MAX_FLOW_STEPS,
  maxWaitAmount,
  newCondition,
  parseWait,
  removeStep,
  replaceStep,
  type Slot,
  slotTarget,
  stepById,
  type WaitUnit,
  waitMinutes,
  waitParts,
} from "./flow-model";
import {
  ACTION_LABEL_KEYS,
  ACTION_TYPES,
  type ActionType,
  draftIssues,
  newAction,
  TASK_ACTIONS,
} from "./rule-model";
import {
  ActionFields,
  PRIORITIES,
  PRIORITY_LABEL_KEYS,
  type WorkspaceRuleOptions,
} from "./workspace-rule-editor";

// The automation canvas: the rule's steps drawn as cards joined by
// arrows, top to bottom. A condition splits into a Yes and a No path side
// by side; a + on every arrow adds a step there. The selected step is
// edited in the panel on the right (below on narrow screens). The tree is
// saved as the rule's flow; flow-model.ts holds every change as a pure
// function.

const WAIT_UNITS = ["minutes", "hours", "days"] as const;
const WAIT_UNIT_KEYS = {
  minutes: "workspaceRules:canvas.units.minutes",
  hours: "workspaceRules:canvas.units.hours",
  days: "workspaceRules:canvas.units.days",
} as const;
const WAIT_SUMMARY_KEYS = {
  minutes: "workspaceRules:canvas.waitMinutes",
  hours: "workspaceRules:canvas.waitHours",
  days: "workspaceRules:canvas.waitDays",
} as const;

/** 1 Monday … 7 Sunday, named in the person's language. */
function weekdayName(day: number, locale: string | undefined) {
  // 2024-01-01 was a Monday.
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, day)));
}

function stepComplete(step: WorkspaceRuleStep): boolean {
  if (step.kind === "condition") return conditionComplete(step.condition);
  if (step.kind === "wait") return true;
  // The draft checks of one action, reused.
  return (
    draftIssues({
      name: "x",
      trigger: { type: "quality_issue_created" },
      actions: [step.action],
      flow: null,
    }).length === 0
  );
}

function Connector() {
  return <div className="h-4 w-px bg-border" aria-hidden />;
}

function AddStep({
  slot,
  disabled,
  full,
  actionsFull,
  onAdd,
}: {
  slot: Slot;
  disabled?: boolean;
  full: boolean;
  actionsFull: boolean;
  onAdd: (
    slot: Slot,
    step:
      | { kind: "action"; type: ActionType }
      | { kind: "condition" }
      | { kind: "wait" },
  ) => void;
}) {
  const { t } = useTranslation();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="outline"
            size="icon-xs"
            className="rounded-full"
            disabled={disabled || full}
            aria-label={t("workspaceRules:canvas.addStep")}
            title={t("workspaceRules:canvas.addStep")}
          />
        }
      >
        <Plus />
      </MenuTrigger>
      <MenuPopup align="center">
        <MenuGroup>
          <MenuGroupLabel>
            {t("workspaceRules:canvas.addAction")}
          </MenuGroupLabel>
          {ACTION_TYPES.map((type) => (
            <MenuItem
              key={type}
              disabled={actionsFull}
              onClick={() => onAdd(slot, { kind: "action", type })}
            >
              <Play />
              {t(ACTION_LABEL_KEYS[type])}
            </MenuItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem onClick={() => onAdd(slot, { kind: "condition" })}>
          <GitBranch />
          {t("workspaceRules:canvas.addCondition")}
        </MenuItem>
        <MenuItem onClick={() => onAdd(slot, { kind: "wait" })}>
          <Clock />
          {t("workspaceRules:canvas.addWait")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function StepCard({
  step,
  selected,
  onSelect,
}: {
  step: WorkspaceRuleStep;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const complete = stepComplete(step);
  let title: string;
  let Icon = Play;
  if (step.kind === "action") {
    title = t(ACTION_LABEL_KEYS[step.action.type]);
  } else if (step.kind === "condition") {
    Icon = GitBranch;
    title = t(CONDITION_LABEL_KEYS[step.condition.type]);
  } else {
    Icon = Clock;
    const { amount, unit } = waitParts(step.minutes);
    title = t(WAIT_SUMMARY_KEYS[unit], { count: amount });
  }
  const kindLabel =
    step.kind === "action"
      ? t("workspaceRules:canvas.kinds.action")
      : step.kind === "condition"
        ? t("workspaceRules:canvas.kinds.condition")
        : t("workspaceRules:canvas.kinds.wait");
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "flex w-56 items-start gap-2 rounded-md border bg-card px-3 py-2 text-left shadow-xs transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected && "border-primary ring-1 ring-primary",
      )}
    >
      <Icon
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className="block text-muted-foreground text-xs">{kindLabel}</span>
        <span className="block truncate font-medium text-sm">{title}</span>
        {step.kind === "condition" &&
          step.condition.type === "title_contains" &&
          step.condition.text && (
            <span className="block truncate text-muted-foreground text-xs">
              “{step.condition.text}”
            </span>
          )}
        {!complete && (
          <span className="block text-warning-foreground text-xs">
            {t("workspaceRules:canvas.needsDetails")}
          </span>
        )}
      </span>
    </button>
  );
}

function ConditionFields({
  condition,
  options,
  disabled,
  onChange,
}: {
  condition: WorkspaceRuleCondition;
  options: WorkspaceRuleOptions;
  disabled?: boolean;
  onChange: (condition: WorkspaceRuleCondition) => void;
}) {
  const { t, i18n } = useTranslation();
  switch (condition.type) {
    case "project_in":
      return (
        <MultiPicker
          values={condition.projectIds}
          options={options.projects}
          label={t("workspaceRules:editor.projects")}
          showLabel
          disabled={disabled}
          onChange={(projectIds) => onChange({ ...condition, projectIds })}
        />
      );
    case "title_contains":
      return (
        <Input
          value={condition.text}
          maxLength={100}
          disabled={disabled}
          aria-label={t("workspaceRules:canvas.titleText")}
          placeholder={t("workspaceRules:canvas.titleText")}
          className="h-8 text-sm"
          onChange={(event) =>
            onChange({ ...condition, text: event.target.value })
          }
        />
      );
    case "has_task":
      return (
        <p className="text-muted-foreground text-xs">
          {t("workspaceRules:canvas.hasTaskHint")}
        </p>
      );
    case "task_priority_is":
      return (
        <MultiPicker
          values={condition.priorities}
          options={PRIORITIES.map((id) => ({
            id,
            name: t(PRIORITY_LABEL_KEYS[id]),
          }))}
          label={t("workspaceRules:editor.priority")}
          showLabel
          disabled={disabled}
          onChange={(priorities) =>
            onChange({
              ...condition,
              priorities: priorities as (typeof PRIORITIES)[number][],
            })
          }
        />
      );
    case "weekday_is":
      return (
        <fieldset className="space-y-1.5">
          <legend className="text-muted-foreground text-xs">
            {t("workspaceRules:canvas.weekdays")}
          </legend>
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map((day) => {
              const on = condition.days.includes(day);
              return (
                <Button
                  key={day}
                  type="button"
                  size="xs"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      ...condition,
                      days: on
                        ? condition.days.filter((entry) => entry !== day)
                        : [...condition.days, day].sort(),
                    })
                  }
                >
                  {weekdayName(day, i18n?.resolvedLanguage)}
                </Button>
              );
            })}
          </div>
        </fieldset>
      );
  }
}

/**
 * How long a step waits. The box keeps what is typed and the unit chosen, and
 * only a time that can be saved goes to the rule; on leaving the box, anything
 * else goes back to the last one.
 */
export function WaitFields({
  minutes,
  disabled,
  onChange,
}: {
  minutes: number;
  disabled?: boolean;
  onChange: (minutes: number) => void;
}) {
  const { t } = useTranslation();
  const amountId = useId();
  const [unit, setUnit] = useState(() => waitParts(minutes).unit);
  const [text, setText] = useState(() => String(waitParts(minutes).amount));
  const valid = parseWait(text, unit) !== null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={amountId}>{t("workspaceRules:canvas.waitFor")}</Label>
      <div className="flex gap-2">
        <Input
          id={amountId}
          type="number"
          min={1}
          max={maxWaitAmount(unit)}
          inputMode="numeric"
          value={text}
          disabled={disabled}
          aria-invalid={valid ? undefined : true}
          className="h-8 w-24 text-sm"
          onChange={(event) => {
            setText(event.target.value);
            const next = parseWait(event.target.value, unit);
            if (next !== null) onChange(next);
          }}
          onBlur={() => {
            if (valid) return;
            const saved = waitParts(minutes);
            setUnit(saved.unit);
            setText(String(saved.amount));
          }}
        />
        <SinglePicker
          value={unit}
          options={WAIT_UNITS.map((id) => ({
            id,
            name: t(WAIT_UNIT_KEYS[id]),
          }))}
          label={t("workspaceRules:canvas.unit")}
          disabled={disabled}
          className="h-8 w-32 text-sm"
          onChange={(value) => {
            const next = value as WaitUnit;
            // The number stays; only past 30 days does it come down.
            const amount = Math.min(
              Math.max(1, Math.round(Number(text)) || 1),
              maxWaitAmount(next),
            );
            setUnit(next);
            setText(String(amount));
            onChange(waitMinutes(amount, next));
          }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {t("workspaceRules:canvas.waitHint")}
      </p>
    </div>
  );
}

function StepPanel({
  step,
  options,
  taskless,
  disabled,
  onChange,
  onRemove,
}: {
  step: WorkspaceRuleStep;
  options: WorkspaceRuleOptions;
  taskless: boolean;
  disabled?: boolean;
  onChange: (step: WorkspaceRuleStep) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {step.kind === "action" && (
        <>
          <SinglePicker
            value={step.action.type}
            options={ACTION_TYPES.map((id) => ({
              id,
              name: t(ACTION_LABEL_KEYS[id]),
            }))}
            label={t("workspaceRules:canvas.actionType")}
            disabled={disabled}
            className="h-8 w-full text-sm"
            onChange={(type) =>
              onChange({
                ...step,
                action: newAction(type as ActionType, {
                  projectId: options.projects[0]?.id,
                }),
              })
            }
          />
          <ActionFields
            action={step.action}
            options={options}
            disabled={disabled}
            onChange={(action) => onChange({ ...step, action })}
          />
          {taskless && TASK_ACTIONS.has(step.action.type) && (
            <p className="text-warning-foreground text-xs">
              {t("workspaceRules:editor.noTaskWarning")}
            </p>
          )}
        </>
      )}
      {step.kind === "condition" && (
        <>
          <SinglePicker
            value={step.condition.type}
            options={CONDITION_TYPES.map((id) => ({
              id,
              name: t(CONDITION_LABEL_KEYS[id]),
            }))}
            label={t("workspaceRules:canvas.conditionType")}
            disabled={disabled}
            className="h-8 w-full text-sm"
            onChange={(type) =>
              onChange({
                ...step,
                condition: newCondition(type as WorkspaceRuleCondition["type"]),
              })
            }
          />
          <ConditionFields
            condition={step.condition}
            options={options}
            disabled={disabled}
            onChange={(condition) => onChange({ ...step, condition })}
          />
          <p className="text-muted-foreground text-xs">
            {t("workspaceRules:canvas.conditionHint")}
          </p>
        </>
      )}
      {step.kind === "wait" && (
        <WaitFields
          key={step.id}
          minutes={step.minutes}
          disabled={disabled}
          onChange={(minutes) => onChange({ ...step, minutes })}
        />
      )}
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive-foreground"
        disabled={disabled}
        onClick={onRemove}
      >
        <Trash2 />
        {step.kind === "condition"
          ? t("workspaceRules:canvas.removeCondition")
          : t("workspaceRules:canvas.removeStep")}
      </Button>
    </div>
  );
}

export function WorkspaceRuleCanvas({
  flow,
  triggerLabel,
  taskless,
  options,
  disabled,
  onChange,
}: {
  flow: WorkspaceRuleFlow;
  triggerLabel: string;
  taskless: boolean;
  options: WorkspaceRuleOptions;
  disabled?: boolean;
  onChange: (flow: WorkspaceRuleFlow) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(null);
  const full = flow.nodes.length >= MAX_FLOW_STEPS;
  const actionsFull = flowActions(flow).length >= MAX_FLOW_ACTIONS;
  const selectedStep = stepById(flow, selected);

  const add: Parameters<typeof AddStep>[0]["onAdd"] = (slot, step) => {
    const result = insertStep(
      flow,
      slot,
      step.kind === "action"
        ? {
            kind: "action",
            action: newAction(step.type, {
              projectId: options.projects[0]?.id,
            }),
          }
        : step.kind === "condition"
          ? { kind: "condition", condition: newCondition("has_task") }
          : { kind: "wait", minutes: 60 },
    );
    onChange(result.flow);
    setSelected(result.id);
  };

  const path = (slot: Slot): React.ReactNode => {
    const target = slotTarget(flow, slot);
    const node = stepById(flow, target);
    return (
      <div className="flex flex-col items-center">
        <Connector />
        <AddStep
          slot={slot}
          disabled={disabled}
          full={full}
          actionsFull={actionsFull}
          onAdd={add}
        />
        {node ? (
          <>
            <Connector />
            <ChevronDown
              className="-mt-1.5 -mb-1 size-3 text-muted-foreground"
              aria-hidden
            />
            {stepView(node)}
          </>
        ) : (
          <span className="mt-1 text-muted-foreground text-xs">
            {t("workspaceRules:canvas.end")}
          </span>
        )}
      </div>
    );
  };

  const stepView = (node: WorkspaceRuleStep): React.ReactNode => (
    <div className="flex flex-col items-center">
      <StepCard
        step={node}
        selected={selected === node.id}
        onSelect={() => setSelected(node.id)}
      />
      {node.kind === "condition" ? (
        <div className="flex items-start gap-6">
          {(["yes", "no"] as const).map((branch) => (
            <div key={branch} className="flex flex-col items-center">
              <Connector />
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 font-medium text-xs",
                  branch === "yes"
                    ? "text-[var(--status-completed)]"
                    : "text-muted-foreground",
                )}
              >
                {branch === "yes"
                  ? t("workspaceRules:canvas.yes")
                  : t("workspaceRules:canvas.no")}
              </span>
              {path({ parent: node.id, branch })}
            </div>
          ))}
        </div>
      ) : (
        path({ parent: node.id, branch: "next" })
      )}
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section
        className="overflow-x-auto rounded-md border bg-muted/30 p-4"
        aria-label={t("workspaceRules:canvas.label")}
        data-tip="automation.canvasArea"
      >
        <div className="mx-auto flex w-max min-w-full flex-col items-center">
          <div className="flex w-56 items-start gap-2 rounded-md border border-primary/40 bg-card px-3 py-2 shadow-xs">
            <Zap className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-muted-foreground text-xs">
                {t("workspaceRules:canvas.kinds.trigger")}
              </span>
              <span className="block truncate font-medium text-sm">
                {triggerLabel}
              </span>
            </span>
          </div>
          {path({ parent: null, branch: "next" })}
        </div>
      </section>
      <aside
        className="space-y-2 rounded-md border bg-card p-3 lg:sticky lg:top-4 lg:self-start"
        aria-label={t("workspaceRules:canvas.stepPanel")}
      >
        {selectedStep ? (
          <StepPanel
            key={selectedStep.id}
            step={selectedStep}
            options={options}
            taskless={taskless}
            disabled={disabled}
            onChange={(step) => onChange(replaceStep(flow, step))}
            onRemove={() => {
              onChange(removeStep(flow, selectedStep.id));
              setSelected(null);
            }}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("workspaceRules:canvas.selectHint")}
          </p>
        )}
      </aside>
    </div>
  );
}

export default WorkspaceRuleCanvas;
