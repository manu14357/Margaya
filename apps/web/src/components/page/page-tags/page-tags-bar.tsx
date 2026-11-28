import { Tag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useSetPageTag } from "@/hooks/mutations/page/use-page-tag-mutations";
import { usePageTags } from "@/hooks/queries/page/use-page-tags";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import PageTagChip, { resolvePageTags } from "./page-tag-chip";
import PageTagManagerDialog from "./page-tag-manager-dialog";
import PageTagPicker from "./page-tag-picker";

type PageTagsBarProps = {
  page: { id: string; tagIds: string[]; capabilities: { canEdit: boolean } };
  projectId: string;
  workspaceId: string;
  /** More controls at the end of the row (collections). */
  trailing?: ReactNode;
};

/**
 * The page's tags under its title. Editors add and remove them; each change
 * is one tag, so two people tagging at once both keep theirs.
 */
export default function PageTagsBar({
  page,
  projectId,
  workspaceId,
  trailing,
}: PageTagsBarProps) {
  const { t } = useTranslation();
  const { data: tags } = usePageTags(workspaceId);
  const setTag = useSetPageTag();
  const { canUpdatePages, isCheckingPermissions } = useWorkspacePermission();
  const [managerOpen, setManagerOpen] = useState(false);
  const canEdit = page.capabilities.canEdit;
  const shown = resolvePageTags(page.tagIds, tags);
  if (!canEdit && shown.length === 0 && !trailing) return null;

  const toggle = (tagId: string, present: boolean) =>
    setTag.mutate(
      { pageId: page.id, projectId, tagId, present },
      {
        onError: (error) =>
          toast.error(pageErrorMessage(error) ?? t("pages:tags.saveError")),
      },
    );

  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-1.5 print:hidden"
      data-slot="page-tags"
    >
      <ul aria-label={t("pages:tags.label")} className="contents">
        {shown.map((tag) => (
          <li key={tag.id} className="contents">
            <PageTagChip
              tag={tag}
              onRemove={canEdit ? () => toggle(tag.id, false) : undefined}
            />
          </li>
        ))}
      </ul>
      {canEdit && (
        <PageTagPicker
          workspaceId={workspaceId}
          tags={tags ?? []}
          selectedIds={page.tagIds}
          onToggle={toggle}
          canCreate={!isCheckingPermissions && canUpdatePages()}
          onManage={() => setManagerOpen(true)}
          label={t("pages:tags.label")}
          trigger={
            <Button
              variant="ghost"
              size="xs"
              className="h-6 gap-1 text-muted-foreground"
            >
              <Tag className="size-3" />
              {shown.length === 0 ? t("pages:tags.addTag") : null}
              <span className="sr-only">
                {shown.length > 0 ? t("pages:tags.editTags") : null}
              </span>
            </Button>
          }
        />
      )}
      {trailing}
      <PageTagManagerDialog
        workspaceId={workspaceId}
        open={managerOpen}
        onOpenChange={setManagerOpen}
      />
    </div>
  );
}
