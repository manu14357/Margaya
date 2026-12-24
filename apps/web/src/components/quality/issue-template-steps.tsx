import { ArrowDown, ArrowUp, Plus, Search, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveWorkspaceAgentIds } from "@/components/ai/agents/use-agent-ids";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import useGetWorkspaceUsers from "@/hooks/queries/workspace-users/use-get-workspace-users";
import { getInitials } from "@/lib/get-initials";
import { toggleApprover } from "@/lib/task-approval/state";
import {
  ACTION_KINDS,
  type ActionKind,
  useQualityLabels,
} from "./quality-labels";

/** The API's limits for a template's lists. */
export const MAX_TEMPLATE_ACTIONS = 20;
export const MAX_TEMPLATE_REVIEWERS = 20;

export type ActionDraft = {
  key: string;
  kind: ActionKind;
  title: string;
  /** Days after the NCR is created; empty for no due date. */
  dueInDays: string;
};

let nextKey = 0;
export const newActionKey = () => `action-${++nextKey}`;

/** A whole number of days from 0 to 365, or empty. */
export function dueDaysValid(value: string): boolean {
  const text = value.trim();
  return text === "" || (/^\d{1,3}$/.test(text) && Number(text) <= 365);
}

/** The draft list as the API takes it, skipping rows without a title. */
export function actionsBody(rows: readonly ActionDraft[]) {
  return rows
    .filter((row) => row.title.trim())
    .map((row) => ({
      kind: row.kind,
      title: row.title.trim(),
      dueInDays: row.dueInDays.trim() ? Number(row.dueInDays) : null,
    }));
}

/** Moves the row at `from` one place up (-1) or down (+1). */
export function moveRow<T>(rows: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  const [row] = next.splice(from, 1);
  if (row !== undefined) next.splice(to, 0, row);
  return next;
}

/** The ordered, typed actions a new NCR opens as sub-tasks. */
export function TemplateActionsField({
  value,
  onChange,
}: {
  value: ActionDraft[];
  onChange: (rows: ActionDraft[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const id = useId();
  const set = (index: number, patch: Partial<ActionDraft>) =>
    onChange(
      value.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    );

  return (
    <fieldset className="space-y-2 border-t pt-4">
      <legend className="font-medium text-sm">
        {t("quality:templates.steps.actions")}
      </legend>
      <p className="text-muted-foreground text-xs">
        {t("quality:templates.steps.actionsHint")}
      </p>
      {value.length > 0 && (
        <ol className="space-y-2">
          {value.map((row, index) => {
            const rowId = `${id}-${row.key}`;
            const name = row.title.trim() || labels.actionKind[row.kind];
            return (
              <li
                key={row.key}
                className="space-y-2 rounded-md border border-border p-2"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="w-5 shrink-0 text-center text-muted-foreground text-xs tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <Select
                    value={row.kind}
                    onValueChange={(kind) =>
                      kind && set(index, { kind: kind as ActionKind })
                    }
                  >
                    <SelectTrigger
                      className="min-w-0 flex-1"
                      aria-label={t("quality:templates.steps.kind")}
                    >
                      <SelectValue>{labels.actionKind[row.kind]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_KINDS.map((kind) => (
                        <SelectItem key={kind} value={kind}>
                          {labels.actionKind[kind]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={index === 0}
                    aria-label={t("quality:templates.steps.up", { name })}
                    title={t("quality:templates.steps.up", { name })}
                    onClick={() => onChange(moveRow(value, index, -1))}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={index === value.length - 1}
                    aria-label={t("quality:templates.steps.down", { name })}
                    title={t("quality:templates.steps.down", { name })}
                    onClick={() => onChange(moveRow(value, index, 1))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("quality:templates.steps.remove", { name })}
                    title={t("quality:templates.steps.remove", { name })}
                    onClick={() =>
                      onChange(value.filter((_, at) => at !== index))
                    }
                  >
                    <X aria-hidden />
                  </Button>
                </div>
                <Input
                  id={`${rowId}-title`}
                  maxLength={200}
                  value={row.title}
                  aria-label={t("quality:templates.steps.title")}
                  placeholder={t("quality:templates.steps.title")}
                  onChange={(event) =>
                    set(index, { title: event.target.value })
                  }
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Label
                    htmlFor={`${rowId}-due`}
                    className="font-normal text-muted-foreground text-xs"
                  >
                    {t("quality:templates.steps.dueIn")}
                  </Label>
                  <Input
                    id={`${rowId}-due`}
                    inputMode="numeric"
                    className="w-20"
                    value={row.dueInDays}
                    aria-invalid={!dueDaysValid(row.dueInDays) || undefined}
                    onChange={(event) =>
                      set(index, { dueInDays: event.target.value })
                    }
                  />
                  <span className="text-muted-foreground text-xs">
                    {t("quality:templates.steps.days")}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={value.length >= MAX_TEMPLATE_ACTIONS}
        onClick={() =>
          onChange([
            ...value,
            {
              key: newActionKey(),
              kind: "containment",
              title: "",
              dueInDays: "",
            },
          ])
        }
      >
        <Plus aria-hidden />
        {t("quality:templates.steps.addAction")}
      </Button>
    </fieldset>
  );
}

/** The workspace members asked to approve a new NCR's task. */
export function TemplateReviewersField({
  workspaceId,
  value,
  ordered,
  onChange,
  onOrderedChange,
}: {
  workspaceId: string;
  value: string[];
  ordered: boolean;
  onChange: (ids: string[]) => void;
  onOrderedChange: (ordered: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [search, setSearch] = useState("");
  const agentIds = useActiveWorkspaceAgentIds(workspaceId);
  const members = useGetWorkspaceUsers({ workspaceId });
  const people = useMemo(
    () =>
      (members.data ?? [])
        .map((member) => member.user)
        .filter(
          (user): user is NonNullable<typeof user> =>
            Boolean(user?.id) && !agentIds.has(user?.id ?? ""),
        )
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    [members.data, agentIds],
  );
  const query = search.trim().toLowerCase();
  const shown = query
    ? people.filter((person) =>
        (person.name ?? "").toLowerCase().includes(query),
      )
    : people;
  const full = value.length >= MAX_TEMPLATE_REVIEWERS;

  return (
    <fieldset className="space-y-2 border-t pt-4">
      <legend className="font-medium text-sm">
        {t("quality:templates.steps.reviewers")}
      </legend>
      <p className="text-muted-foreground text-xs">
        {t("quality:templates.steps.reviewersHint")}
      </p>
      {people.length > 8 && (
        <div className="relative">
          <Search className="-translate-y-1/2 pointer-events-none absolute z-10 start-2.5 top-1/2 size-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("quality:templates.steps.search")}
            aria-label={t("quality:templates.steps.search")}
            className="ps-8"
          />
        </div>
      )}
      <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border p-1">
        {shown.map((person) => {
          const checked = value.includes(person.id);
          const rowId = `${id}-${person.id}`;
          return (
            <li key={person.id}>
              <label
                htmlFor={rowId}
                className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 hover:bg-accent/60"
              >
                <Checkbox
                  id={rowId}
                  checked={checked}
                  disabled={!checked && full}
                  onCheckedChange={(next) =>
                    onChange(toggleApprover(value, person.id, Boolean(next)))
                  }
                />
                <Avatar className="size-6">
                  {person.image && <AvatarImage src={person.image} alt="" />}
                  <AvatarFallback className="text-[10px]">
                    {getInitials(person.name ?? "")}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {person.name}
                </span>
                {checked && ordered && value.length > 1 && (
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {t("quality:templates.steps.position", {
                      position: value.indexOf(person.id) + 1,
                    })}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {value.length > 1 && (
        <div className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
          <Checkbox
            id={`${id}-ordered`}
            checked={ordered}
            onCheckedChange={(next) => onOrderedChange(next === true)}
          />
          <label htmlFor={`${id}-ordered`} className="text-sm">
            {t("quality:templates.steps.ordered")}
          </label>
        </div>
      )}
    </fieldset>
  );
}
