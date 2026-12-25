import { History, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  WorkspaceRule,
  WorkspaceRuleVersion,
} from "@/fetchers/workspace-rule/workspace-rules";
import { useRestoreWorkspaceRuleVersion } from "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations";
import { useWorkspaceRuleVersions } from "@/hooks/queries/workspace-rule/use-workspace-rules";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { TRIGGER_LABEL_KEYS } from "./rule-model";

// A rule's earlier saves, newest first, each with who saved it and when.
// Restoring one saves it as the rule now (the API checks it like any save),
// so it becomes the newest version and acts for whoever restored it.

function summary(
  version: WorkspaceRuleVersion,
  t: (key: string, values?: Record<string, unknown>) => string,
) {
  if (!version.trigger) return t("workspaceRules:versions.outdated");
  const trigger = t(TRIGGER_LABEL_KEYS[version.trigger.type]);
  return version.flow
    ? t("workspaceRules:canvasSummary", {
        trigger,
        count: version.flow.nodes.length,
      })
    : t("workspaceRules:summary", { trigger, count: version.actions.length });
}

export function RuleVersionsDialog({
  workspaceId,
  rule,
  onClose,
}: {
  workspaceId: string;
  rule: WorkspaceRule;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const versions = useWorkspaceRuleVersions(workspaceId, rule.id);
  const restore = useRestoreWorkspaceRuleVersion(workspaceId);

  const bringBack = (version: WorkspaceRuleVersion) =>
    restore.mutate(
      { ruleId: rule.id, versionId: version.id },
      {
        onSuccess: () => {
          toast.success(
            t("workspaceRules:versions.restored", { version: version.version }),
          );
          onClose();
        },
        onError: (error) =>
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : t("workspaceRules:versions.restoreError"),
          ),
      },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="border-border border-b px-6 py-5">
          <DialogTitle>
            {t("workspaceRules:versions.title", { name: rule.name })}
          </DialogTitle>
          <DialogDescription>
            {t("workspaceRules:versions.hint")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-6 py-4">
          {versions.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : versions.isError ? (
            <ErrorDisplay
              error={versions.error}
              title={t("workspaceRules:versions.loadError")}
              onRetry={() => void versions.refetch()}
            />
          ) : (versions.data?.versions.length ?? 0) === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("workspaceRules:versions.empty")}
            </p>
          ) : (
            <ol className="divide-y divide-border rounded-md border">
              {versions.data?.versions.map((version) => (
                <li
                  key={version.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
                >
                  <History
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate font-medium text-sm">
                      {t("workspaceRules:versions.label", {
                        version: version.version,
                      })}
                      {version.current
                        ? ` · ${t("workspaceRules:versions.current")}`
                        : ""}
                      {version.name !== rule.name ? ` · ${version.name}` : ""}
                    </p>
                    <p className="truncate text-muted-foreground text-xs">
                      {summary(version, t)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {t("workspaceRules:versions.savedBy", {
                        name:
                          version.savedBy?.name ??
                          t("workspaceRules:versions.someone"),
                        time: formatRelativeTime(
                          version.createdAt,
                          i18n?.resolvedLanguage,
                        ),
                      })}
                    </p>
                  </div>
                  {!version.current && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!version.restorable || restore.isPending}
                      loading={
                        restore.isPending &&
                        restore.variables?.versionId === version.id
                      }
                      title={
                        version.restorable
                          ? undefined
                          : t("workspaceRules:versions.outdated")
                      }
                      aria-label={t("workspaceRules:versions.restoreLabel", {
                        version: version.version,
                      })}
                      onClick={() => bringBack(version)}
                    >
                      <RotateCcw />
                      {t("workspaceRules:versions.restore")}
                    </Button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
        <DialogFooter className="border-border border-t px-6 py-4">
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default RuleVersionsDialog;
