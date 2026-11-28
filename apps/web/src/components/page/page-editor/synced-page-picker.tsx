import { Search } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageLogo from "@/components/page/page-logo";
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import type { PageSummary } from "@/types/page";

const MAX_RESULTS = 100;

/**
 * Pages a synced block may show: live ones other than the page itself,
 * whose title holds the query, A to Z.
 */
export function syncablePages(
  pages: readonly PageSummary[],
  query: string,
  currentPageId: string,
  untitled: string,
): PageSummary[] {
  const needle = query.trim().toLowerCase();
  return pages
    .filter((page) => !page.archivedAt && page.id !== currentPageId)
    .filter(
      (page) =>
        !needle || (page.title || untitled).toLowerCase().includes(needle),
    )
    .sort((a, b) => (a.title || untitled).localeCompare(b.title || untitled))
    .slice(0, MAX_RESULTS);
}

type SyncedPagePickerProps = {
  open: boolean;
  projectId: string;
  currentPageId: string;
  onPick: (pageId: string) => void;
  onClose: () => void;
};

/** Picks a page of the project to show live inside this one. */
export default function SyncedPagePicker({
  open,
  projectId,
  currentPageId,
  onPick,
  onClose,
}: SyncedPagePickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const pages = useGetPages(projectId, { enabled: open });
  const untitled = t("pages:list.untitled");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const results = useMemo(
    () => syncablePages(pages.data ?? [], deferred, currentPageId, untitled),
    [pages.data, deferred, currentPageId, untitled],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("pages:editor.syncedPage.pickerTitle")}</DialogTitle>
          <DialogDescription>
            {t("pages:editor.syncedPage.pickerDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          <InputGroup>
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("pages:editor.syncedPage.searchPlaceholder")}
              aria-label={t("pages:editor.syncedPage.searchPlaceholder")}
              onKeyDown={(event) => {
                if (event.key === "Enter" && results[0]) {
                  event.preventDefault();
                  onPick(results[0].id);
                }
              }}
            />
          </InputGroup>
          {pages.isLoading ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-3/4" />
            </div>
          ) : pages.isError ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("pages:editor.syncedPage.loadFailed")}
            </p>
          ) : results.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("pages:editor.syncedPage.noResults")}
            </p>
          ) : (
            <ul
              className="flex max-h-80 flex-col gap-0.5 overflow-y-auto"
              aria-label={t("pages:editor.syncedPage.results")}
            >
              {results.map((page) => (
                <li key={page.id}>
                  <button
                    type="button"
                    onClick={() => onPick(page.id)}
                    className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 motion-reduce:transition-none"
                  >
                    <PageLogo
                      logoKind={page.logoKind}
                      logoValue={page.logoValue}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {page.title || untitled}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("pages:editor.syncedPage.cancel")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
