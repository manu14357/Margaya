import { useMemo } from "react";
import { useAgents } from "@/hooks/queries/ai/use-agents";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import useGetCustomFieldsByProject from "@/hooks/queries/custom-field/use-get-custom-fields-by-project";
import useGetCycles from "@/hooks/queries/cycle/use-get-cycles";
import useGetLabelsByWorkspace from "@/hooks/queries/label/use-get-labels-by-workspace";
import useGetModules from "@/hooks/queries/module/use-get-modules";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import useGetWorkspaceUsers from "@/hooks/queries/workspace-users/use-get-workspace-users";

// What a rule's builder rows can pick from: the project's columns, cycles,
// modules and custom fields, and the workspace's people, labels, roles and
// the projects the viewer can see (for "Create task").

export type Option = { id: string; name: string };

/** Built-in workspace roles a notify can name; custom roles add to them. */
const BUILT_IN_ROLES = ["owner", "admin", "member", "viewer"] as const;

export type RuleOptions = {
  /** The rule's own project. */
  projectId?: string;
  columns: (Option & { slug: string; group?: string })[];
  people: Option[];
  labels: string[];
  cycles: Option[];
  modules: Option[];
  /** Custom fields with their type, a formula's result and the choices of
   *  a dropdown or multi-select (conditions offer what fits the type). */
  fields: (Option & {
    type?: string;
    formulaResult?: string;
    choices?: string[];
  })[];
  /** Live projects of the workspace the viewer sees, for "Create task". */
  projects?: Option[];
  /** Workspace role names (built-in first, then custom). */
  workspaceRoles?: string[];
  /** Enabled agents, for "Run agent" (by agent id). */
  agents?: Option[];
};

function named(value: unknown): Option | null {
  if (!value || typeof value !== "object") return null;
  const { id, name } = value as { id?: unknown; name?: unknown };
  return typeof id === "string" && typeof name === "string"
    ? { id, name }
    : null;
}

export function useRuleOptions(projectId: string): RuleOptions {
  const { data: workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id ?? "";
  const { data: columns } = useGetColumns(projectId);
  const { data: members } = useGetWorkspaceUsers({ workspaceId });
  const { data: labels } = useGetLabelsByWorkspace(workspaceId);
  const { data: cycles } = useGetCycles(projectId, "all");
  const { data: modules } = useGetModules(projectId, "active");
  const { data: fields } = useGetCustomFieldsByProject(projectId);
  const { data: agents } = useAgents(workspaceId || undefined);
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: roles } = useWorkspaceRoles(workspaceId || undefined);

  return useMemo(
    () => ({
      projectId,
      columns: (columns ?? []).map((column) => ({
        id: column.id,
        name: column.name,
        slug: column.slug,
        group: (column as { group?: string }).group,
      })),
      people: (members ?? []).map((member) => ({
        id: member.userId,
        name: member.user.name || member.user.email,
      })),
      labels: [
        ...new Set(
          ((labels ?? []) as { name: string }[]).map((label) => label.name),
        ),
      ].sort((a, b) => a.localeCompare(b)),
      cycles: ((cycles ?? []) as unknown[]).flatMap((cycle) => {
        const option = named(cycle);
        return option ? [option] : [];
      }),
      modules: ((modules ?? []) as unknown[]).flatMap((module) => {
        const option = named(module);
        return option ? [option] : [];
      }),
      fields: ((fields ?? []) as unknown[]).flatMap((field) => {
        const option = named(field);
        if (!option) return [];
        const { type, options, formula } = field as {
          type?: unknown;
          options?: unknown;
          formula?: { result?: unknown } | null;
        };
        const choices = Array.isArray(options)
          ? options.filter((item): item is string => typeof item === "string")
          : undefined;
        return [
          {
            ...option,
            ...(typeof type === "string" ? { type } : {}),
            ...(typeof formula?.result === "string"
              ? { formulaResult: formula.result }
              : {}),
            ...(choices ? { choices } : {}),
          },
        ];
      }),
      projects: ((projects ?? []) as unknown[]).flatMap((project) => {
        const option = named(project);
        const archived = (project as { archivedAt?: unknown }).archivedAt;
        return option && !archived ? [option] : [];
      }),
      workspaceRoles: [
        ...new Set([
          ...BUILT_IN_ROLES,
          ...(roles ?? []).map((role) => role.role),
        ]),
      ].filter((role) => role !== "guest"),
      agents: (agents ?? [])
        .filter((agent) => agent.enabled)
        .map((agent) => ({ id: agent.id, name: agent.name })),
    }),
    [
      projectId,
      columns,
      members,
      labels,
      cycles,
      modules,
      fields,
      agents,
      projects,
      roles,
    ],
  );
}
