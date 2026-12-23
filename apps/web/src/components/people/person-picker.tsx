import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveWorkspaceAgentIds } from "@/components/ai/agents/use-agent-ids";
import {
  type FieldProps,
  SearchSelect,
  stateOf,
} from "@/components/inventory/pickers";
import { PersonAvatar } from "@/components/module/module-people";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Department } from "@/fetchers/people/people";
import { useDepartments } from "@/hooks/queries/people/use-people";
import { useSkills } from "@/hooks/queries/people/use-skills";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";

// The People app's form fields. They hold ids; the picker looks its own
// label up.

type PickerProps = FieldProps & {
  workspaceId: string;
  value: string | null;
  onChange: (id: string | null) => void;
  /** Offers "none" (null) first when given. */
  noneLabel?: string;
};

const matches = (text: string, search: string) =>
  text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());

/** Departments with the ones inside them right after, and how deep. */
export function departmentTree<T extends Pick<Department, "id" | "parentId">>(
  departments: readonly T[],
): (T & { depth: number })[] {
  const known = new Set(departments.map(({ id }) => id));
  const inside = new Map<string | null, T[]>();
  for (const one of departments) {
    const parent =
      one.parentId && known.has(one.parentId) ? one.parentId : null;
    inside.set(parent, [...(inside.get(parent) ?? []), one]);
  }
  const rows: (T & { depth: number })[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const one of inside.get(parent) ?? []) {
      rows.push({ ...one, depth });
      add(one.id, depth + 1);
    }
  };
  add(null, 0);
  return rows;
}

export function DepartmentPicker({
  workspaceId,
  value,
  onChange,
  excludeIds = [],
  ...field
}: PickerProps & { excludeIds?: readonly string[] }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = useDepartments(workspaceId);
  const rows = useMemo(() => departmentTree(query.data ?? []), [query.data]);
  return (
    <SearchSelect
      {...field}
      value={value}
      chosen={rows.find(({ id }) => id === value) ?? null}
      options={rows.filter(
        (row) => !excludeIds.includes(row.id) && matches(row.name, search),
      )}
      state={stateOf(query)}
      onOpenChange={() => {}}
      search={search}
      onSearchChange={setSearch}
      onSelect={(row) => onChange(row?.id ?? null)}
      text={(row) => row.name}
      placeholder={t("people:people.pickers.department")}
      searchLabel={t("people:people.pickers.searchDepartment")}
      emptyText={
        search.trim()
          ? t("people:people.pickers.noMatch")
          : t("people:people.pickers.noDepartments")
      }
      row={(row) => (
        <span
          className="flex min-w-0 items-baseline gap-2"
          style={{ paddingInlineStart: `${row.depth * 0.875}rem` }}
        >
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {row.people}
          </span>
        </span>
      )}
    />
  );
}

/** A skill that is in use; a chosen one that is off keeps its name. */
export function SkillPicker({
  workspaceId,
  value,
  valueName,
  onChange,
  ...field
}: PickerProps & {
  /** The chosen skill's name, for a reader who can't list skills. */
  valueName?: string | null;
}) {
  const { t } = useTranslation();
  const { canReadSkills } = useWorkspacePermission();
  const [search, setSearch] = useState("");
  const allowed = canReadSkills();
  const query = useSkills(workspaceId, allowed);
  const skills = query.data?.skills ?? [];
  const chosen =
    skills.find(({ id }) => id === value) ??
    (value && valueName ? { id: value, name: valueName, process: null } : null);
  return (
    <SearchSelect<{
      id: string;
      name: string;
      process: { name: string } | null;
    }>
      {...field}
      disabled={field.disabled || !allowed}
      value={value}
      chosen={chosen}
      options={skills.filter(
        (skill) =>
          (skill.active || skill.id === value) && matches(skill.name, search),
      )}
      state={stateOf(query)}
      onOpenChange={() => {}}
      search={search}
      onSearchChange={setSearch}
      onSelect={(skill) => onChange(skill?.id ?? null)}
      text={(skill) => skill.name}
      placeholder={t("people:people.pickers.skill")}
      searchLabel={t("people:people.pickers.searchSkill")}
      emptyText={
        search.trim()
          ? t("people:people.pickers.noMatch")
          : t("people:people.pickers.noSkills")
      }
      row={(skill) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">{skill.name}</span>
          {skill.process && (
            <span className="max-w-[45%] shrink-0 truncate text-muted-foreground text-xs">
              {skill.process.name}
            </span>
          )}
        </span>
      )}
    />
  );
}

export type Member = { id: string; name: string; image: string | null };

/** The people of the workspace: no guests and no AI agents. */
export function useMembers(workspaceId: string) {
  const query = useGetActiveWorkspaceUsers(workspaceId);
  const agentIds = useActiveWorkspaceAgentIds(workspaceId);
  const members = useMemo<Member[]>(
    () =>
      (query.data?.members ?? [])
        .filter(
          (member) => member.role !== "guest" && !agentIds.has(member.userId),
        )
        .map((member) => ({
          id: member.userId,
          name: member.user?.name || member.user?.email || "",
          image: member.user?.image ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [query.data, agentIds],
  );
  return { ...query, members };
}

/** One member, or only among `people` when the choice is narrower. */
export function MemberPicker({
  workspaceId,
  value,
  onChange,
  people,
  excludeIds = [],
  ...field
}: PickerProps & {
  people?: readonly Member[];
  excludeIds?: readonly string[];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = useMembers(workspaceId);
  const list = people ?? query.members;
  return (
    <SearchSelect<Member>
      {...field}
      value={value}
      chosen={
        list.find(({ id }) => id === value) ??
        query.members.find(({ id }) => id === value) ??
        null
      }
      options={list.filter(
        (one) => !excludeIds.includes(one.id) && matches(one.name, search),
      )}
      state={people ? "ready" : stateOf(query)}
      onOpenChange={() => {}}
      search={search}
      onSearchChange={setSearch}
      onSelect={(one) => onChange(one?.id ?? null)}
      text={(one) => one.name}
      placeholder={t("people:people.pickers.person")}
      searchLabel={t("people:people.pickers.searchPerson")}
      emptyText={t("people:people.pickers.noMatch")}
      row={(one) => (
        <span className="flex min-w-0 items-center gap-2">
          <PersonAvatar person={one} className="shrink-0" />
          <span className="min-w-0 truncate">{one.name}</span>
        </span>
      )}
    />
  );
}

/** Several members, ticked in a list. */
export function MemberChecklist({
  workspaceId,
  value,
  onChange,
  label,
  mark,
}: {
  workspaceId: string;
  value: readonly string[];
  onChange: (ids: string[]) => void;
  label: string;
  /** A word after a name, such as "has it". */
  mark?: (userId: string) => string | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const [search, setSearch] = useState("");
  const { members } = useMembers(workspaceId);
  const shown = members.filter(({ name }) => matches(name, search));
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="font-medium text-sm">{label}</legend>
      {members.length > 8 && (
        <div className="relative">
          <Search
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("people:people.pickers.searchPerson")}
            aria-label={t("people:people.pickers.searchPerson")}
            className="[&_[data-slot=input]]:ps-8"
          />
        </div>
      )}
      <ul className="max-h-52 overflow-y-auto rounded-md border border-border p-1">
        {shown.length === 0 && (
          <li className="px-2 py-1.5 text-muted-foreground text-sm">
            {t("people:people.pickers.noMatch")}
          </li>
        )}
        {shown.map((one) => {
          const id = `${base}-${one.id}`;
          const word = mark?.(one.id);
          return (
            <li key={one.id}>
              <label
                htmlFor={id}
                className={cn(
                  "flex min-h-9 cursor-pointer items-center gap-2.5 rounded px-2 py-1 hover:bg-accent/60 pointer-coarse:min-h-11",
                )}
              >
                <Checkbox
                  id={id}
                  checked={value.includes(one.id)}
                  onCheckedChange={(on) =>
                    onChange(
                      on
                        ? [...value.filter((other) => other !== one.id), one.id]
                        : value.filter((other) => other !== one.id),
                    )
                  }
                />
                <PersonAvatar person={one} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {one.name}
                </span>
                {word && (
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {word}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/**
 * Departments that approve, for the approval policy editor. Hidden while
 * People is off and nothing is chosen; a reader who can't list departments
 * still sees (and may untick) the chosen ones by name.
 */
export function DepartmentApprovers({
  workspaceId,
  value,
  chosen,
  max,
  onChange,
}: {
  workspaceId: string;
  value: readonly string[];
  /** The saved departments' names. */
  chosen: readonly { id: string; name: string }[];
  max: number;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadPeople } = useWorkspacePermission();
  const on = isEnabled("people");
  const query = useDepartments(workspaceId, on && canReadPeople());
  const rows = useMemo(() => {
    const listed = departmentTree(query.data ?? []);
    const known = new Set(listed.map(({ id }) => id));
    return [
      ...listed,
      ...chosen
        .filter(({ id }) => !known.has(id))
        .map((one) => ({ ...one, parentId: null, depth: 0 })),
    ];
  }, [query.data, chosen]);
  if (!on && value.length === 0) return null;
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium text-sm">
        {t("people:people.approvers.title")}
      </legend>
      <p className="text-muted-foreground text-xs">
        {t("people:people.approvers.hint")}
      </p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("people:people.pickers.noDepartments")}
        </p>
      ) : (
        <ul className="max-h-40 overflow-y-auto rounded-md border border-border p-1">
          {rows.map((row) => {
            const id = `${base}-${row.id}`;
            const checked = value.includes(row.id);
            return (
              <li key={row.id}>
                <label
                  htmlFor={id}
                  className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded px-2 py-1 hover:bg-accent/60 pointer-coarse:min-h-11"
                  style={{
                    paddingInlineStart: `${0.5 + row.depth * 0.875}rem`,
                  }}
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    disabled={!checked && value.length >= max}
                    onCheckedChange={(next) =>
                      onChange(
                        next
                          ? [
                              ...value.filter((other) => other !== row.id),
                              row.id,
                            ]
                          : value.filter((other) => other !== row.id),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {row.name}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

/**
 * The skill an operation asks for itself, on routing and order operations.
 * Nothing while People is off or the reader can't see skills.
 */
export function OperationSkillField({
  workspaceId,
  value,
  name,
  onChange,
}: {
  workspaceId: string;
  value: string | null;
  /** The saved skill's name. */
  name?: string | null;
  onChange: (skillId: string | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadSkills } = useWorkspacePermission();
  if (!isEnabled("people") || !canReadSkills()) return null;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{t("people:skills.operationSkill")}</Label>
      <SkillPicker
        id={id}
        workspaceId={workspaceId}
        noneLabel={t("people:skills.noOperationSkill")}
        value={value}
        valueName={name}
        onChange={onChange}
      />
      <p className="text-muted-foreground text-xs">
        {t("people:skills.operationSkillHint")}
      </p>
    </div>
  );
}
