import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchSelect, stateOf } from "@/components/inventory/pickers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import useGetProjects from "@/hooks/queries/project/use-get-projects";

type Option = { id: string; name: string };

const matching = (options: Option[], search: string) => {
  const word = search.trim().toLowerCase();
  return word
    ? options.filter(({ name }) => name.toLowerCase().includes(word))
    : options;
};

/** Picks the page that is a revision's text: a project, then its page. */
export function PageBodyDialog({
  workspaceId,
  open,
  onOpenChange,
  onChoose,
  pending,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (pageId: string) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const ids = { project: useId(), page: useId() };
  const [projectId, setProjectId] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [projectSearch, setProjectSearch] = useState("");
  const [pageSearch, setPageSearch] = useState("");
  useEffect(() => {
    if (open) setPageId(null);
  }, [open]);
  const projects = useGetProjects({ workspaceId });
  const pages = useGetPages(projectId ?? "", { enabled: open });
  const projectOptions: Option[] = (projects.data ?? []).map((project) => ({
    id: project.id,
    name: project.name,
  }));
  const pageOptions: Option[] = (pages.data ?? [])
    // A private page would show its title to every reader of the document.
    .filter((page) => !page.archivedAt && page.access === "public")
    .map((page) => ({
      id: page.id,
      name: page.title || t("quality:documents.body.untitled"),
    }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("quality:documents.body.choosePage")}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          <p className="text-muted-foreground text-sm">
            {t("quality:documents.body.choosePageDescription")}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={ids.project}>
              {t("quality:documents.body.project")}
            </Label>
            <SearchSelect<Option>
              id={ids.project}
              value={projectId}
              chosen={projectOptions.find(({ id }) => id === projectId) ?? null}
              options={matching(projectOptions, projectSearch)}
              state={stateOf(projects)}
              onOpenChange={() => {}}
              search={projectSearch}
              onSearchChange={setProjectSearch}
              onSelect={(option) => {
                setProjectId(option?.id ?? null);
                setPageId(null);
              }}
              text={(option) => option.name}
              placeholder={t("quality:documents.body.projectPlaceholder")}
              searchLabel={t("quality:documents.body.searchProject")}
              emptyText={t("quality:documents.body.noProject")}
              row={(option) => (
                <span className="min-w-0 truncate">{option.name}</span>
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.page}>{t("quality:documents.body.page")}</Label>
            <SearchSelect<Option>
              id={ids.page}
              disabled={!projectId}
              value={pageId}
              chosen={pageOptions.find(({ id }) => id === pageId) ?? null}
              options={matching(pageOptions, pageSearch)}
              state={stateOf(pages)}
              onOpenChange={() => {}}
              search={pageSearch}
              onSearchChange={setPageSearch}
              onSelect={(option) => setPageId(option?.id ?? null)}
              text={(option) => option.name}
              placeholder={t("quality:documents.body.pagePlaceholder")}
              searchLabel={t("quality:documents.body.searchPage")}
              emptyText={t("quality:documents.body.noPage")}
              row={(option) => (
                <span className="min-w-0 truncate">{option.name}</span>
              )}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            disabled={!pageId}
            loading={pending}
            onClick={() => pageId && onChoose(pageId)}
          >
            {t("quality:documents.body.use")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
