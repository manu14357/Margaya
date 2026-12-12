import { useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  ListRowStatic,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import type { SkillDetail, SkillRequirement } from "@/fetchers/people/skills";
import { useUpdateProcess } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useSkillMutations } from "@/hooks/mutations/people/use-skill-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { LevelBadge } from "./people-ui";
import { RequirementDialog, useSkillPolicyLabels } from "./skill-dialogs";

type Rule = { requiresSkill?: boolean; skillPolicy?: "block" | "warn" };

/** Whether a process asks for a skill: kept with the process itself. */
export function useProcessSkillRule(workspaceId: string) {
  const queryClient = useQueryClient();
  const update = useUpdateProcess();
  const { canManageWorkCenters } = useWorkspacePermission();
  return {
    allowed: canManageWorkCenters(),
    isPending: update.isPending,
    save: async (processId: string, rule: Rule) => {
      await update.mutateAsync({ id: processId, json: rule });
      await queryClient.invalidateQueries({
        queryKey: ["people", workspaceId],
      });
    },
  };
}

/** Which work asks for the skill, and what happens without it. */
export function SkillNeeds({
  workspaceId,
  skill,
}: {
  workspaceId: string;
  skill: SkillDetail;
}) {
  const { t } = useTranslation();
  const id = useId();
  const policies = useSkillPolicyLabels();
  const { canUpdateSkills } = useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const keeps = canUpdateSkills();
  const rule = useProcessSkillRule(workspaceId);
  const { removeRequirement } = useSkillMutations(workspaceId, skill.id);
  const [open, setOpen] = useState<SkillRequirement | "new" | null>(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("people:skills.failed")));
  const { process } = skill;
  const saveRule = (change: Rule) =>
    process && void rule.save(process.id, change).catch(failed);

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {process && (
        <RecordSection id={`${id}-process`} title={t("people:skills.process")}>
          <div className="divide-y divide-border/60 rounded-md border border-border bg-card">
            <div className="flex items-center justify-between gap-4 px-3 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor={`${id}-requires`}>
                  {t("people:skills.needs.asks", { process: process.name })}
                </Label>
                <p className="text-muted-foreground text-xs">
                  {t("people:skills.needs.asksHint")}
                </p>
              </div>
              <Switch
                id={`${id}-requires`}
                checked={process.requiresSkill}
                disabled={!rule.allowed || rule.isPending}
                onCheckedChange={(requiresSkill) => saveRule({ requiresSkill })}
              />
            </div>
            {process.requiresSkill && (
              <div className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <Label htmlFor={`${id}-policy`}>
                  {t("people:skills.needs.without")}
                </Label>
                <OptionSelect
                  id={`${id}-policy`}
                  className="sm:w-56"
                  disabled={!rule.allowed || rule.isPending}
                  value={process.policy}
                  onChange={(value) =>
                    saveRule({
                      skillPolicy: value === "warn" ? "warn" : "block",
                    })
                  }
                  options={[
                    { value: "block", label: policies.block },
                    { value: "warn", label: policies.warn },
                  ]}
                />
              </div>
            )}
          </div>
        </RecordSection>
      )}
      <RecordSection
        id={`${id}-needs`}
        title={t("people:skills.needs.title")}
        actions={
          keeps && (
            <Button size="xs" variant="outline" onClick={() => setOpen("new")}>
              <Plus aria-hidden />
              {t("people:skills.needs.add")}
            </Button>
          )
        }
      >
        {skill.requirements.length === 0 ? (
          <SectionEmpty>{t("people:skills.needs.empty")}</SectionEmpty>
        ) : (
          <SectionList>
            {skill.requirements.map((one) => {
              const name = one.item
                ? `${one.item.number} · ${one.item.name}`
                : (one.workCenter?.name ?? "");
              const label = t("people:skills.actionsFor", { name });
              return (
                <li key={one.id}>
                  <ListRowStatic
                    title={name}
                    meta={
                      <>
                        <MetaLine
                          parts={[
                            one.item
                              ? t("people:skills.needs.item")
                              : t("people:skills.needs.workCenter"),
                            policies[one.policy],
                          ]}
                        />
                        <LevelBadge level={one.minLevel} />
                      </>
                    }
                    actions={
                      keeps ? (
                        <Menu>
                          <MenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={label}
                                title={label}
                              />
                            }
                          >
                            <MoreHorizontal aria-hidden />
                          </MenuTrigger>
                          <MenuPopup align="end">
                            <MenuItem onClick={() => setOpen(one)}>
                              <Pencil aria-hidden />
                              {t("people:skills.needs.change")}
                            </MenuItem>
                            <MenuItem
                              variant="destructive"
                              onClick={() =>
                                removeRequirement.mutate(one.id, {
                                  onSuccess: () =>
                                    toast.success(t("people:skills.saved")),
                                  onError: failed,
                                })
                              }
                            >
                              <Trash2 aria-hidden />
                              {t("people:skills.needs.remove")}
                            </MenuItem>
                          </MenuPopup>
                        </Menu>
                      ) : undefined
                    }
                  />
                </li>
              );
            })}
          </SectionList>
        )}
        {isEnabled("production") && (
          <p className="text-muted-foreground text-xs">
            {skill.routingOperations > 0
              ? t("people:skills.needs.operations", {
                  count: skill.routingOperations,
                })
              : t("people:skills.needs.operationsHint")}
          </p>
        )}
      </RecordSection>
      {open && (
        <RequirementDialog
          workspaceId={workspaceId}
          skillId={skill.id}
          requirement={open === "new" ? null : open}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
