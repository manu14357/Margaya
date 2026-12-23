import { Link, useNavigate } from "@tanstack/react-router";
import { GitPullRequestArrow } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  STAGES,
  StageChip,
} from "@/components/change-request/change-request-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ChangeRequestStage } from "@/fetchers/change-request/change-request";
import type { IssueDetail } from "@/fetchers/quality/quality";
import { useStartChangeRequest } from "@/hooks/mutations/quality/use-quality-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText } from "./quality-states";
import { QualitySection, SectionEmpty, SectionList } from "./quality-ui";

/** Items on the NCR's lines, once each, in line order. */
export function lineItemsOf(
  lines: readonly { itemId: string | null; description: string }[],
) {
  const seen = new Map<string, string>();
  for (const line of lines) {
    if (line.itemId && !seen.has(line.itemId)) {
      seen.set(line.itemId, line.description);
    }
  }
  return [...seen].map(([id, description]) => ({ id, description }));
}

const isStage = (stage: string): stage is ChangeRequestStage =>
  (STAGES as readonly string[]).includes(stage);

/**
 * Change requests started from the NCR (or whose task links to it), with
 * "Start change request" for people who may raise one.
 */
export function IssueChangeRequestsSection({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canCreateChangeRequests, isCheckingPermissions } =
    useWorkspacePermission();
  const [starting, setStarting] = useState(false);
  const itemsOn = apps.isEnabled("items");
  const mayStart =
    itemsOn && canEdit && !isCheckingPermissions && canCreateChangeRequests();
  const rows = issue.changeRequests;
  if (!itemsOn && rows.length === 0) return null;
  if (!mayStart && rows.length === 0) return null;

  return (
    <QualitySection
      id="quality-change-requests"
      title={t("quality:changeRequests.title")}
      actions={
        mayStart ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setStarting(true)}
          >
            <GitPullRequestArrow aria-hidden className="size-3" />
            {t("quality:changeRequests.start")}
          </Button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <SectionEmpty>{t("quality:changeRequests.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                params={{
                  workspaceId,
                  projectId: row.projectId,
                  taskId: row.taskId,
                }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {row.number}
              </Link>
              {isStage(row.stage) && <StageChip stage={row.stage} />}
            </li>
          ))}
        </SectionList>
      )}
      {starting && (
        <StartChangeRequestDialog
          workspaceId={workspaceId}
          issue={issue}
          onClose={() => setStarting(false)}
        />
      )}
    </QualitySection>
  );
}

function StartChangeRequestDialog({
  workspaceId,
  issue,
  onClose,
}: {
  workspaceId: string;
  issue: IssueDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const ids = { title: useId(), reason: useId(), items: useId() };
  const start = useStartChangeRequest(workspaceId, issue.id);
  const items = useMemo(() => lineItemsOf(issue.lineItems), [issue.lineItems]);
  const [title, setTitle] = useState(
    `${issue.number} ${issue.task.title}`.slice(0, 500),
  );
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState<string[]>(() =>
    items.map((item) => item.id),
  );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    start.mutate(
      {
        title: title.trim(),
        reason: reason.trim() || null,
        itemIds: picked,
      },
      {
        onSuccess: (result) => {
          toast.success(
            t("quality:changeRequests.started", {
              number: result.changeRequest.number,
            }),
          );
          onClose();
          void navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
            params: {
              workspaceId,
              projectId: result.changeRequest.projectId,
              taskId: result.changeRequest.taskId,
            },
          });
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:changeRequests.dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("quality:changeRequests.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.title}>
                {t("quality:changeRequests.titleLabel")}
              </Label>
              <Input
                id={ids.title}
                required
                maxLength={500}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.reason}>
                {t("quality:changeRequests.reason")}
              </Label>
              <Textarea
                id={ids.reason}
                rows={3}
                maxLength={10000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {items.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="font-medium text-sm">
                  {t("quality:changeRequests.items")}
                </legend>
                <p className="text-muted-foreground text-xs">
                  {t("quality:changeRequests.itemsHint")}
                </p>
                {items.map((item) => {
                  const rowId = `${ids.items}-${item.id}`;
                  return (
                    <div
                      key={item.id}
                      className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11"
                    >
                      <Checkbox
                        id={rowId}
                        checked={picked.includes(item.id)}
                        onCheckedChange={(checked) =>
                          setPicked((current) =>
                            checked
                              ? [...current, item.id]
                              : current.filter((id) => id !== item.id),
                          )
                        }
                      />
                      <label htmlFor={rowId} className="break-words text-sm">
                        {item.description}
                      </label>
                    </div>
                  );
                })}
              </fieldset>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={start.isPending}
              disabled={!title.trim()}
            >
              {t("quality:changeRequests.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
