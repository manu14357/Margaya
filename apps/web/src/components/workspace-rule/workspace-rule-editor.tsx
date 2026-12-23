import { List, Plus, Trash2, Workflow } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  MultiPicker,
  SinglePicker,
} from "@/components/project/automation-rules/pickers";
import type { Option } from "@/components/project/automation-rules/use-rule-options";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { WorkspaceRuleAction } from "@/fetchers/workspace-rule/workspace-rules";
import { asList, linearFlow } from "./flow-model";
import {
  ACTION_LABEL_KEYS,
  ACTION_TYPES,
  type ActionType,
  newAction,
  type RuleDraft,
  TASK_ACTIONS,
  TASKLESS_TRIGGERS,
  TRIGGER_LABEL_KEYS,
  TRIGGER_TYPES,
  takesProjects,
  triggerOf,
} from "./rule-model";
import { WorkspaceRuleCanvas } from "./workspace-rule-canvas";

// The workspace rule builder: a name, one trigger (with its filters) and up
// to five actions. Follows the project rules editor's layout.

export type WorkspaceRuleOptions = {
  projects: Option[];
  people: Option[];
  workspaceRoles: string[];
  /** Chat integrations of projects you can see. */
  chats: Option[];
  /** Workspace webhooks. */
  webhooks: Option[];
};

export const PRIORITIES = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;
export const PRIORITY_LABEL_KEYS = {
  "no-priority": "workspaceRules:priorities.no-priority",
  low: "workspaceRules:priorities.low",
  medium: "workspaceRules:priorities.medium",
  high: "workspaceRules:priorities.high",
  urgent: "workspaceRules:priorities.urgent",
} as const;

export const MAX_ACTIONS = 5;

// Passed as a value: i18next would read the braces as its own placeholders.
const TEMPLATE_VARIABLES =
  "{{record.number}}, {{record.title}}, {{rule.name}}, {{today}}";

export function ActionFields({
  action,
  options,
  disabled,
  onChange,
}: {
  action: WorkspaceRuleAction;
  options: WorkspaceRuleOptions;
  disabled?: boolean;
  onChange: (action: WorkspaceRuleAction) => void;
}) {
  const { t } = useTranslation();
  const linkId = useId();
  const priorityOptions = PRIORITIES.map((id) => ({
    id,
    name: t(PRIORITY_LABEL_KEYS[id]),
  }));
  switch (action.type) {
    case "create_task":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <SinglePicker
            value={action.projectId}
            options={options.projects}
            label={t("workspaceRules:editor.project")}
            placeholder={t("workspaceRules:editor.chooseProject")}
            disabled={disabled}
            className="h-8 w-full text-sm"
            onChange={(projectId) => onChange({ ...action, projectId })}
          />
          <Input
            value={action.title}
            maxLength={200}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.taskTitle")}
            placeholder={t("workspaceRules:editor.taskTitle")}
            className="h-8 text-sm"
            onChange={(event) =>
              onChange({ ...action, title: event.target.value })
            }
          />
          <SinglePicker
            value={action.priority ?? ""}
            options={priorityOptions}
            label={t("workspaceRules:editor.priority")}
            placeholder={t("workspaceRules:editor.priority")}
            disabled={disabled}
            className="h-8 w-full text-sm"
            onChange={(priority) =>
              onChange({
                ...action,
                priority: priority as (typeof PRIORITIES)[number],
              })
            }
          />
          <Input
            type="number"
            min={0}
            max={365}
            inputMode="numeric"
            value={action.dueInDays ?? ""}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.dueInDays")}
            placeholder={t("workspaceRules:editor.dueInDays")}
            className="h-8 text-sm"
            onChange={(event) => {
              const value = event.target.value;
              const { dueInDays: _drop, ...rest } = action;
              onChange(
                value === ""
                  ? rest
                  : {
                      ...rest,
                      dueInDays: Math.max(0, Math.min(365, Number(value))),
                    },
              );
            }}
          />
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch
              id={linkId}
              checked={action.linkRecord !== false}
              disabled={disabled}
              onCheckedChange={(linkRecord) =>
                onChange({ ...action, linkRecord })
              }
            />
            <Label htmlFor={linkId} className="font-normal text-sm">
              {t("workspaceRules:editor.linkRecord")}
            </Label>
          </div>
        </div>
      );
    case "notify":
      return (
        <div className="space-y-2">
          <MultiPicker
            values={action.userIds ?? []}
            options={options.people}
            label={t("workspaceRules:editor.people")}
            showLabel
            disabled={disabled}
            onChange={(userIds) => onChange({ ...action, userIds })}
          />
          <MultiPicker
            values={action.workspaceRoles ?? []}
            options={options.workspaceRoles.map((role) => ({
              id: role,
              name: role,
            }))}
            label={t("workspaceRules:editor.roles")}
            showLabel
            disabled={disabled}
            onChange={(workspaceRoles) =>
              onChange({ ...action, workspaceRoles })
            }
          />
          <Textarea
            value={action.message ?? ""}
            maxLength={500}
            rows={2}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.message")}
            placeholder={t("workspaceRules:editor.messagePlaceholder")}
            onChange={(event) =>
              onChange({ ...action, message: event.target.value })
            }
          />
          <p className="text-muted-foreground text-xs">
            {t("workspaceRules:editor.notifyHint")}
          </p>
        </div>
      );
    case "post_to_chat":
    case "send_webhook": {
      const chat = action.type === "post_to_chat";
      const choices = chat ? options.chats : options.webhooks;
      return (
        <div className="space-y-2">
          {choices.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {chat
                ? t("workspaceRules:editor.noChats")
                : t("workspaceRules:editor.noWebhooks")}
            </p>
          ) : (
            <SinglePicker
              value={chat ? action.integrationId : action.webhookId}
              options={choices}
              label={
                chat
                  ? t("workspaceRules:editor.chat")
                  : t("workspaceRules:editor.webhook")
              }
              placeholder={
                chat
                  ? t("workspaceRules:editor.chooseChat")
                  : t("workspaceRules:editor.chooseWebhook")
              }
              disabled={disabled}
              className="h-8 w-full text-sm sm:w-80"
              onChange={(id) =>
                onChange(
                  action.type === "post_to_chat"
                    ? { ...action, integrationId: id }
                    : { ...action, webhookId: id },
                )
              }
            />
          )}
          <Textarea
            value={action.message ?? ""}
            maxLength={500}
            rows={2}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.message")}
            placeholder={t("workspaceRules:editor.outboundPlaceholder")}
            onChange={(event) =>
              onChange({ ...action, message: event.target.value })
            }
          />
          <p className="text-muted-foreground text-xs">
            {chat
              ? t("workspaceRules:editor.chatHint")
              : t("workspaceRules:editor.webhookHint")}
          </p>
        </div>
      );
    }
    case "assign_task":
      return (
        <MultiPicker
          values={action.userIds}
          options={options.people}
          label={t("workspaceRules:editor.assignees")}
          showLabel
          disabled={disabled}
          onChange={(userIds) => onChange({ ...action, userIds })}
        />
      );
    case "set_task_priority":
      return (
        <SinglePicker
          value={action.priority}
          options={priorityOptions}
          label={t("workspaceRules:editor.priority")}
          disabled={disabled}
          onChange={(priority) =>
            onChange({
              ...action,
              priority: priority as (typeof PRIORITIES)[number],
            })
          }
        />
      );
    case "set_task_due_date":
      return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Input
            type="number"
            min={0}
            max={365}
            inputMode="numeric"
            value={action.offsetDays}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.offsetDays")}
            className="h-8 w-24 text-sm"
            onChange={(event) =>
              onChange({
                ...action,
                offsetDays: Math.max(
                  0,
                  Math.min(365, Number(event.target.value) || 0),
                ),
              })
            }
          />
          <span className="text-muted-foreground">
            {t("workspaceRules:editor.daysAfterRun")}
          </span>
        </div>
      );
    case "set_task_status":
      return (
        <div className="space-y-1">
          <Input
            value={action.columnName}
            maxLength={80}
            disabled={disabled}
            aria-label={t("workspaceRules:editor.columnName")}
            placeholder={t("workspaceRules:editor.columnName")}
            className="h-8 text-sm sm:w-64"
            onChange={(event) =>
              onChange({ ...action, columnName: event.target.value })
            }
          />
          <p className="text-muted-foreground text-xs">
            {t("workspaceRules:editor.columnHint")}
          </p>
        </div>
      );
  }
}

export function WorkspaceRuleEditor({
  draft,
  options,
  disabled,
  onChange,
}: {
  draft: RuleDraft;
  options: WorkspaceRuleOptions;
  disabled?: boolean;
  onChange: (draft: RuleDraft) => void;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const criticalId = useId();
  const trigger = draft.trigger;
  const triggerOptions = TRIGGER_TYPES.map((id) => ({
    id,
    name: t(TRIGGER_LABEL_KEYS[id]),
  }));
  const taskless = TASKLESS_TRIGGERS.has(trigger.type);
  const setAction = (index: number, action: WorkspaceRuleAction) =>
    onChange({
      ...draft,
      actions: draft.actions.map((current, at) =>
        at === index ? action : current,
      ),
    });
  const addAction = (type: ActionType) =>
    onChange({
      ...draft,
      actions: [
        ...draft.actions,
        newAction(type, { projectId: options.projects[0]?.id }),
      ],
    });

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={nameId}>{t("workspaceRules:editor.name")}</Label>
        <Input
          id={nameId}
          value={draft.name}
          maxLength={120}
          disabled={disabled}
          placeholder={t("workspaceRules:editor.namePlaceholder")}
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 font-medium text-sm">
          {t("workspaceRules:editor.when")}
        </legend>
        <SinglePicker
          value={trigger.type}
          options={triggerOptions}
          label={t("workspaceRules:editor.trigger")}
          disabled={disabled}
          className="h-8 w-full text-sm sm:w-80"
          onChange={(type) =>
            onChange({
              ...draft,
              trigger: triggerOf(type as RuleDraft["trigger"]["type"], trigger),
            })
          }
        />
        {takesProjects(trigger.type) && (
          <MultiPicker
            values={"projectIds" in trigger ? (trigger.projectIds ?? []) : []}
            options={options.projects}
            label={t("workspaceRules:editor.projects")}
            emptyLabel={t("workspaceRules:editor.anyProject")}
            showLabel
            disabled={disabled}
            onChange={(projectIds) =>
              onChange({
                ...draft,
                trigger: {
                  ...trigger,
                  ...(projectIds.length ? { projectIds } : { projectIds: [] }),
                } as RuleDraft["trigger"],
              })
            }
          />
        )}
        {trigger.type === "inspection_failed" && (
          <div className="flex items-center gap-2">
            <Switch
              id={criticalId}
              checked={trigger.criticalOnly === true}
              disabled={disabled}
              onCheckedChange={(criticalOnly) =>
                onChange({ ...draft, trigger: { ...trigger, criticalOnly } })
              }
            />
            <Label htmlFor={criticalId} className="font-normal text-sm">
              {t("workspaceRules:editor.criticalOnly")}
            </Label>
          </div>
        )}
      </fieldset>

      {draft.flow ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium text-sm">
              {t("workspaceRules:editor.then")}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled || asList(draft.flow) === null}
              title={
                asList(draft.flow) === null
                  ? t("workspaceRules:canvas.listUnavailable")
                  : undefined
              }
              onClick={() => {
                const actions = draft.flow ? asList(draft.flow) : null;
                if (actions) onChange({ ...draft, actions, flow: null });
              }}
            >
              <List />
              {t("workspaceRules:canvas.useList")}
            </Button>
          </div>
          <WorkspaceRuleCanvas
            flow={draft.flow}
            triggerLabel={t(TRIGGER_LABEL_KEYS[trigger.type])}
            taskless={taskless}
            options={options}
            disabled={disabled}
            onChange={(flow) => onChange({ ...draft, flow })}
          />
        </section>
      ) : (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium text-sm">
              {t("workspaceRules:editor.then")}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              data-tip="automation.canvas"
              onClick={() =>
                onChange({ ...draft, flow: linearFlow(draft.actions) })
              }
            >
              <Workflow />
              {t("workspaceRules:canvas.useCanvas")}
            </Button>
          </div>
          {draft.actions.length === 0 && (
            <p className="text-muted-foreground text-xs">
              {t("workspaceRules:editor.noActions")}
            </p>
          )}
          <ol className="space-y-2">
            {draft.actions.map((action, index) => (
              <li
                // Actions have no id; their place is their identity here.
                // biome-ignore lint/suspicious/noArrayIndexKey: ordered list
                key={index}
                className="space-y-2 rounded-md border bg-card p-3"
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium text-sm">
                    {t(ACTION_LABEL_KEYS[action.type])}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    aria-label={t("workspaceRules:editor.removeAction")}
                    title={t("workspaceRules:editor.removeAction")}
                    onClick={() =>
                      onChange({
                        ...draft,
                        actions: draft.actions.filter((_, at) => at !== index),
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
                <ActionFields
                  action={action}
                  options={options}
                  disabled={disabled}
                  onChange={(next) => setAction(index, next)}
                />
                {taskless && TASK_ACTIONS.has(action.type) && (
                  <p className="text-warning-foreground text-xs">
                    {t("workspaceRules:editor.noTaskWarning")}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {draft.actions.length < MAX_ACTIONS && (
            <Menu>
              <MenuTrigger
                render={
                  <Button variant="outline" size="sm" disabled={disabled} />
                }
              >
                <Plus />
                {t("workspaceRules:editor.addAction")}
              </MenuTrigger>
              <MenuPopup align="start">
                {ACTION_TYPES.map((type) => (
                  <MenuItem key={type} onClick={() => addAction(type)}>
                    {t(ACTION_LABEL_KEYS[type])}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          )}
        </section>
      )}
      <p className="text-muted-foreground text-xs">
        {t("workspaceRules:editor.variables", {
          variables: TEMPLATE_VARIABLES,
        })}
      </p>
    </div>
  );
}

export default WorkspaceRuleEditor;
