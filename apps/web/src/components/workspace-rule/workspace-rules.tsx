import { History, Pencil, Trash2, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsEmptyState } from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { WorkspaceRule } from "@/fetchers/workspace-rule/workspace-rules";
import {
  useCreateWorkspaceRule,
  useDeleteWorkspaceRule,
  useUpdateWorkspaceRule,
} from "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import {
  useWorkspaceRuleDestinations,
  useWorkspaceRules,
} from "@/hooks/queries/workspace-rule/use-workspace-rules";
import useGetWorkspaceUsers from "@/hooks/queries/workspace-users/use-get-workspace-users";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import {
  draftIssues,
  draftToInput,
  type RuleDraft,
  TRIGGER_LABEL_KEYS,
} from "./rule-model";
import { RuleTestPanel } from "./rule-test-panel";
import { RuleVersionsDialog } from "./rule-versions-dialog";
import {
  WorkspaceRuleEditor,
  type WorkspaceRuleOptions,
} from "./workspace-rule-editor";

// Settings → Workspace → Automation: the workspace's rules with on/off
// switches and the builder. Project rules live in each project's workflow
// settings and are not shown here.

const BUILT_IN_ROLES = ["owner", "admin", "member", "viewer"] as const;

const CHAT_TYPE_LABEL_KEYS = {
  slack: "workspaceRules:editor.chatTypes.slack",
  discord: "workspaceRules:editor.chatTypes.discord",
  mattermost: "workspaceRules:editor.chatTypes.mattermost",
  telegram: "workspaceRules:editor.chatTypes.telegram",
} as const;

export type Editing = { ruleId: string | null; draft: RuleDraft };

function toDraft(rule: WorkspaceRule): RuleDraft {
  return {
    name: rule.name,
    trigger: rule.trigger,
    actions: rule.flow ? [] : rule.actions,
    flow: rule.flow,
  };
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function useWorkspaceRuleOptions(
  workspaceId: string,
): WorkspaceRuleOptions {
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: members } = useGetWorkspaceUsers({ workspaceId });
  const { data: roles } = useWorkspaceRoles(workspaceId || undefined);
  const { data: destinations } = useWorkspaceRuleDestinations(
    workspaceId || undefined,
  );
  const { t } = useTranslation();
  return useMemo(
    () => ({
      projects: ((projects ?? []) as unknown[]).flatMap((project) => {
        const { id, name, archivedAt } = project as {
          id?: unknown;
          name?: unknown;
          archivedAt?: unknown;
        };
        return typeof id === "string" && typeof name === "string" && !archivedAt
          ? [{ id, name }]
          : [];
      }),
      people: (members ?? []).map((member) => ({
        id: member.userId,
        name: member.user.name || member.user.email,
      })),
      workspaceRoles: [
        ...new Set([
          ...BUILT_IN_ROLES,
          ...(roles ?? []).map((role) => role.role),
        ]),
      ].filter((role) => role !== "guest"),
      chats: (destinations?.chats ?? []).map((chat) => ({
        id: chat.id,
        name: `${t(CHAT_TYPE_LABEL_KEYS[chat.type])} · ${chat.projectName}`,
      })),
      webhooks: (destinations?.webhooks ?? []).map((hook) => ({
        id: hook.id,
        name: hook.name ? `${hook.name} (${hook.host})` : hook.host,
      })),
    }),
    [projects, members, roles, destinations, t],
  );
}

function RuleRow({
  rule,
  onEdit,
  onVersions,
  onToggle,
  onDelete,
}: {
  rule: WorkspaceRule;
  onEdit: () => void;
  onVersions: () => void;
  onToggle: (enabled: boolean) => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const switchId = `workspace-rule-${rule.id}`;
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <Zap className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <label
          htmlFor={switchId}
          className="block truncate font-medium text-sm"
        >
          {rule.name}
        </label>
        <p className="truncate text-muted-foreground text-xs">
          {rule.flow
            ? t("workspaceRules:canvasSummary", {
                trigger: t(TRIGGER_LABEL_KEYS[rule.trigger.type]),
                count: rule.flow.nodes.length,
              })
            : t("workspaceRules:summary", {
                trigger: t(TRIGGER_LABEL_KEYS[rule.trigger.type]),
                count: rule.actions.length,
              })}
          {" · "}
          {rule.lastRunAt
            ? t("workspaceRules:lastRun", {
                count: rule.runCount,
                time: formatRelativeTime(
                  rule.lastRunAt,
                  i18n?.resolvedLanguage,
                ),
              })
            : t("workspaceRules:neverRan")}
        </p>
        {rule.turnedOffReason === "failing" && !rule.enabled && (
          <p className="text-warning-foreground text-xs">
            {t("workspaceRules:turnedOffFailing")}
          </p>
        )}
      </div>
      <span className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("workspaceRules:edit", { name: rule.name })}
          title={t("workspaceRules:edit", { name: rule.name })}
          onClick={onEdit}
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("workspaceRules:versions.open", { name: rule.name })}
          title={t("workspaceRules:versions.open", { name: rule.name })}
          onClick={onVersions}
        >
          <History />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("workspaceRules:delete", { name: rule.name })}
          title={t("workspaceRules:delete", { name: rule.name })}
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      </span>
      <Switch
        id={switchId}
        checked={rule.enabled}
        aria-label={t("workspaceRules:toggle", { name: rule.name })}
        onCheckedChange={onToggle}
      />
    </li>
  );
}

export function WorkspaceRules({
  workspaceId,
  editing,
  onEditingChange,
}: {
  workspaceId: string;
  editing: Editing | null;
  onEditingChange: (editing: Editing | null) => void;
}) {
  const { t } = useTranslation();
  const rules = useWorkspaceRules(workspaceId);
  const options = useWorkspaceRuleOptions(workspaceId);
  const create = useCreateWorkspaceRule(workspaceId);
  const update = useUpdateWorkspaceRule(workspaceId);
  const remove = useDeleteWorkspaceRule(workspaceId);
  const [pendingDelete, setPendingDelete] = useState<WorkspaceRule | null>(
    null,
  );
  const [versionsOf, setVersionsOf] = useState<WorkspaceRule | null>(null);
  const saving = create.isPending || update.isPending;

  const save = async () => {
    if (!editing || draftIssues(editing.draft).length > 0) return;
    try {
      const input = draftToInput(editing.draft);
      if (editing.ruleId) {
        const { enabled: _keep, ...patch } = input;
        await update.mutateAsync({ ruleId: editing.ruleId, patch });
      } else {
        await create.mutateAsync(input);
      }
      toast.success(t("workspaceRules:toast.saved"));
      onEditingChange(null);
    } catch (error) {
      toast.error(errorMessage(error, t("workspaceRules:toast.saveError")));
    }
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    remove.mutate(pendingDelete.id, {
      onSuccess: () => {
        toast.success(t("workspaceRules:toast.deleted"));
        setPendingDelete(null);
      },
      onError: (error) =>
        toast.error(errorMessage(error, t("workspaceRules:toast.saveError"))),
    });
  };

  const list = rules.data?.rules ?? [];

  return (
    <div className="space-y-4">
      {rules.isLoading && (
        <div
          className="space-y-2 rounded-md border bg-card p-3"
          aria-busy="true"
        >
          {[0, 1].map((index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      )}
      {rules.isError && (
        <ErrorDisplay
          error={rules.error}
          onRetry={() => void rules.refetch()}
        />
      )}
      {!rules.isLoading && !rules.isError && list.length === 0 && !editing && (
        <SettingsEmptyState
          icon={<Zap />}
          title={t("workspaceRules:empty")}
          description={t("workspaceRules:emptyHint")}
        />
      )}
      {list.length > 0 && (
        <ul className="divide-y rounded-md border border-border bg-card">
          {list.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              onEdit={() =>
                onEditingChange({ ruleId: rule.id, draft: toDraft(rule) })
              }
              onToggle={(enabled) =>
                update.mutate(
                  { ruleId: rule.id, patch: { enabled } },
                  {
                    onError: (error) =>
                      toast.error(
                        errorMessage(
                          error,
                          t("workspaceRules:toast.saveError"),
                        ),
                      ),
                  },
                )
              }
              onVersions={() => setVersionsOf(rule)}
              onDelete={() => setPendingDelete(rule)}
            />
          ))}
        </ul>
      )}

      {editing && (
        <div className="space-y-4 rounded-lg border border-border bg-muted/40 p-4">
          <WorkspaceRuleEditor
            draft={editing.draft}
            options={options}
            disabled={saving}
            onChange={(draft) => onEditingChange({ ...editing, draft })}
          />
          <RuleTestPanel
            workspaceId={workspaceId}
            draft={editing.draft}
            disabled={saving}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onEditingChange(null)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              size="sm"
              loading={saving}
              disabled={draftIssues(editing.draft).length > 0}
              onClick={() => void save()}
            >
              {t("workspaceRules:editor.save")}
            </Button>
          </div>
        </div>
      )}

      {versionsOf && (
        <RuleVersionsDialog
          workspaceId={workspaceId}
          rule={versionsOf}
          onClose={() => setVersionsOf(null)}
        />
      )}

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("workspaceRules:deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("workspaceRules:deleteDescription", {
                name: pendingDelete?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={remove.isPending}
            >
              {remove.isPending
                ? t("common:actions.deleting")
                : t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default WorkspaceRules;
