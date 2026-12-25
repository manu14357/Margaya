import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy, FilePlus2, Sparkles } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { draftIssueReport, type ReportDraft } from "@/fetchers/ai/plant";
import type { IssueDetail } from "@/fetchers/quality/quality";
import { useCreatePage } from "@/hooks/mutations/page/use-create-page";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { taskUrl } from "@/lib/task-key";
import { toast } from "@/lib/toast";
import { AskButton, AskProblem, CheckThis, Working } from "./plant-ui";

type Section = ReportDraft["sections"][number];
type SectionKey = Section["key"];

/** The report as Markdown; a part nobody wrote says so. */
export function reportMarkdown(
  sections: readonly { title: string; text: string }[],
  missing: string,
) {
  return sections
    .map(({ title, text }) => `## ${title}\n\n${text.trim() || `_${missing}_`}`)
    .join("\n\n");
}

/**
 * A draft 8D report from what the NCR holds. Parts it says nothing about
 * stay empty for a person to fill in; nothing is saved until they copy it or
 * make a page of it.
 */
export function ReportDraftButton(props: {
  workspaceId: string;
  issue: IssueDetail;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <AskButton
        app="quality"
        projectId={props.issue.projectId}
        label={t("ai:plant.report.button")}
        onClick={() => setOpen(true)}
      />
      {open && <ReportDraftDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportDraftDialog({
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
  const locale = useAiLocale();
  const id = useId();
  const { isEnabled } = useProjectFeatures({
    projectId: issue.projectId,
    workspaceId,
  });
  const { canCreatePages } = useWorkspacePermission();
  const createPage = useCreatePage();
  const [texts, setTexts] = useState<Partial<Record<SectionKey, string>>>({});
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => draftIssueReport(issue.id, locale),
    onSuccess: ({ sections }) =>
      setTexts(
        Object.fromEntries(sections.map(({ key, text }) => [key, text])),
      ),
  });
  // The dialog opens to do this one thing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per open
  useEffect(() => ask.mutate(), []);

  const titles: Record<SectionKey, string> = {
    team: t("ai:plant.report.team"),
    problem: t("ai:plant.report.problem"),
    containment: t("ai:plant.report.containment"),
    root_cause: t("ai:plant.report.rootCause"),
    chosen_actions: t("ai:plant.report.chosenActions"),
    implemented_actions: t("ai:plant.report.implementedActions"),
    prevention: t("ai:plant.report.prevention"),
    closure: t("ai:plant.report.closure"),
  };
  const sections = ask.data?.sections ?? [];
  const markdown = () =>
    reportMarkdown(
      sections.map(({ key }) => ({
        title: titles[key],
        text: texts[key] ?? "",
      })),
      t("ai:plant.report.missing"),
    );
  const copy = async () => {
    if (await copyToClipboard(markdown())) toast.success(t("ai:plant.copied"));
    else toast.error(t("ai:plant.copyFailed"));
  };
  const save = () => {
    const url = taskUrl({
      workspaceId,
      projectId: issue.projectId,
      taskId: issue.task.id,
    });
    createPage.mutate(
      {
        projectId: issue.projectId,
        title: t("ai:plant.report.pageTitle", { number: issue.number }),
        content: `[${issue.number}](${url})\n\n${markdown()}\n`,
        aiAssist: { feature: "quality_assist" },
      },
      {
        onSuccess: (page) => {
          toast.success(t("ai:plant.report.saved"), {
            action: {
              label: t("ai:writing.summary.openPage"),
              onClick: () =>
                void navigate({
                  to: "/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
                  params: {
                    workspaceId,
                    projectId: issue.projectId,
                    pageId: page.id,
                  },
                }),
            },
          });
          onClose();
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("ai:plant.saveFailed"))),
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && !createPage.isPending && onClose()}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            {t("ai:plant.report.title", { number: issue.number })}
          </DialogTitle>
          <DialogDescription>
            {t("ai:plant.report.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {!ask.isError && !ask.data ? (
            <Working label={t("ai:plant.report.drafting")} />
          ) : ask.isError ? (
            <AskProblem error={ask.error} />
          ) : (
            sections.map((section, index) => (
              <div key={section.key} className="space-y-1.5">
                <Label htmlFor={`${id}-${section.key}`}>
                  {`${index + 1}. ${titles[section.key]}`}
                </Label>
                <Textarea
                  id={`${id}-${section.key}`}
                  className="min-h-20"
                  value={texts[section.key] ?? ""}
                  placeholder={t("ai:plant.report.empty")}
                  onChange={(event) =>
                    setTexts({ ...texts, [section.key]: event.target.value })
                  }
                />
                {section.unknownNumbers.length > 0 &&
                  texts[section.key] === section.text && (
                    <CheckThis>
                      {t("ai:plant.unknownNumbers", {
                        numbers: section.unknownNumbers.join(", "),
                      })}
                    </CheckThis>
                  )}
              </div>
            ))
          )}
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={createPage.isPending}
            onClick={onClose}
          >
            {t("ai:plant.close")}
          </Button>
          {ask.isError && (
            <Button type="button" onClick={() => ask.mutate()}>
              {t("ai:writing.preview.retry")}
            </Button>
          )}
          {ask.data && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => void copy()}
              >
                <Copy aria-hidden />
                {t("ai:plant.copy")}
              </Button>
              {isEnabled("pages") && canCreatePages() && (
                <Button
                  type="button"
                  loading={createPage.isPending}
                  onClick={save}
                >
                  <FilePlus2 aria-hidden />
                  {t("ai:plant.report.save")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
