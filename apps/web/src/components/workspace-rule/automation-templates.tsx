import { Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  MultiPicker,
  SinglePicker,
} from "@/components/project/automation-rules/pickers";
import { SettingsEmptyState } from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import type { AutomationTemplate } from "@/fetchers/workspace-rule/workspace-rules";
import { useSwitchOnAutomationTemplate } from "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations";
import { useAutomationTemplates } from "@/hooks/queries/workspace-rule/use-workspace-rules";
import { toast } from "@/lib/toast";
import { useWorkspaceRuleOptions } from "./workspace-rules";

// Ready-made automations: one card each, "Switch on" asks for the person or
// project it needs and makes a normal rule (editable in the list above).
// Templates whose app is off are hidden; the API refuses them too.

const TEMPLATE_KEYS: Record<string, { name: string; description: string }> = {
  ncr_assign_lead: {
    name: "workspaceRules:templates.ncr_assign_lead.name",
    description: "workspaceRules:templates.ncr_assign_lead.description",
  },
  machine_down_urgent: {
    name: "workspaceRules:templates.machine_down_urgent.name",
    description: "workspaceRules:templates.machine_down_urgent.description",
  },
  inspection_failed_fix: {
    name: "workspaceRules:templates.inspection_failed_fix.name",
    description: "workspaceRules:templates.inspection_failed_fix.description",
  },
  work_order_late_tell: {
    name: "workspaceRules:templates.work_order_late_tell.name",
    description: "workspaceRules:templates.work_order_late_tell.description",
  },
  sales_order_late_tell: {
    name: "workspaceRules:templates.sales_order_late_tell.name",
    description: "workspaceRules:templates.sales_order_late_tell.description",
  },
  quote_accepted_tell: {
    name: "workspaceRules:templates.quote_accepted_tell.name",
    description: "workspaceRules:templates.quote_accepted_tell.description",
  },
  service_follow_up: {
    name: "workspaceRules:templates.service_follow_up.name",
    description: "workspaceRules:templates.service_follow_up.description",
  },
  skill_expiring_tell: {
    name: "workspaceRules:templates.skill_expiring_tell.name",
    description: "workspaceRules:templates.skill_expiring_tell.description",
  },
};

function SwitchOnDialog({
  workspaceId,
  template,
  onClose,
}: {
  workspaceId: string;
  template: AutomationTemplate | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const options = useWorkspaceRuleOptions(workspaceId);
  const switchOn = useSwitchOnAutomationTemplate(workspaceId);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [projectId, setProjectId] = useState("");
  const keys = template ? TEMPLATE_KEYS[template.key] : undefined;
  const needsPeople = template?.needs.includes("people") ?? false;
  const needsProject = template?.needs.includes("project") ?? false;
  const ready =
    (!needsPeople || userIds.length > 0) && (!needsProject || projectId);

  const submit = () => {
    if (!template || !ready) return;
    switchOn.mutate(
      {
        templateKey: template.key,
        input: {
          ...(keys ? { name: t(keys.name) } : {}),
          ...(needsPeople ? { userIds } : {}),
          ...(needsProject ? { projectId } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success(t("workspaceRules:templates.switchedOn"));
          onClose();
        },
        onError: (error) =>
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : t("workspaceRules:toast.saveError"),
          ),
      },
    );
  };

  return (
    <Dialog
      open={Boolean(template)}
      onOpenChange={(open) => {
        if (!open && !switchOn.isPending) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{keys ? t(keys.name) : ""}</DialogTitle>
          <DialogDescription>
            {keys ? t(keys.description) : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {needsPeople && (
            <MultiPicker
              values={userIds}
              options={options.people}
              label={t("workspaceRules:templates.people")}
              showLabel
              onChange={setUserIds}
            />
          )}
          {needsProject && (
            <SinglePicker
              value={projectId}
              options={options.projects}
              label={t("workspaceRules:templates.project")}
              placeholder={t("workspaceRules:editor.chooseProject")}
              className="h-8 w-full text-sm"
              onChange={setProjectId}
            />
          )}
          <p className="text-muted-foreground text-xs">
            {t("workspaceRules:templates.actsForYou")}
          </p>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            loading={switchOn.isPending}
            disabled={!ready}
            onClick={submit}
          >
            {t("workspaceRules:templates.switchOn")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function AutomationTemplates({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const templates = useAutomationTemplates(workspaceId);
  const [open, setOpen] = useState<AutomationTemplate | null>(null);
  // A new dialog each time one opens: no people or project from the last one.
  const [opened, setOpened] = useState(0);

  if (templates.isLoading) {
    return (
      <div className="grid gap-2 sm:grid-cols-2" aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-24 w-full" />
        ))}
      </div>
    );
  }
  if (templates.isError) {
    return (
      <ErrorDisplay
        error={templates.error}
        onRetry={() => void templates.refetch()}
      />
    );
  }
  const list = (templates.data?.templates ?? []).filter(
    (template) => template.available && TEMPLATE_KEYS[template.key],
  );
  if (list.length === 0) {
    return (
      <SettingsEmptyState
        icon={<Sparkles />}
        title={t("workspaceRules:templates.empty")}
        description={t("workspaceRules:templates.emptyHint")}
      />
    );
  }
  return (
    <>
      <ul className="grid gap-2 sm:grid-cols-2">
        {list.map((template) => {
          const keys = TEMPLATE_KEYS[template.key];
          if (!keys) return null;
          const on = template.ruleIds.length > 0;
          return (
            <li
              key={template.key}
              className="flex flex-col gap-2 rounded-md border bg-card p-3"
            >
              <div className="flex items-start gap-2">
                <span className="min-w-0 flex-1 font-medium text-sm">
                  {t(keys.name)}
                </span>
                {on && (
                  <Badge variant="outline" className="shrink-0">
                    <Check aria-hidden />
                    {t("workspaceRules:templates.on")}
                  </Badge>
                )}
              </div>
              <p className="flex-1 text-muted-foreground text-xs">
                {t(keys.description)}
              </p>
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  data-tip={
                    template === list[0] ? "automation.switchOn" : undefined
                  }
                  onClick={() => {
                    setOpened((count) => count + 1);
                    setOpen(template);
                  }}
                >
                  {on
                    ? t("workspaceRules:templates.switchOnAgain")
                    : t("workspaceRules:templates.switchOn")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <SwitchOnDialog
        key={opened}
        workspaceId={workspaceId}
        template={open}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

export default AutomationTemplates;
