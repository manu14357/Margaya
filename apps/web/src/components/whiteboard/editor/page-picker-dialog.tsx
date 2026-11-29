// These components read the board controller (the scene, the view) while
// rendering. It is a mutable object whose identity never changes, so
// compiler memoisation would freeze those reads.
"use no memo";

import { Search } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageLogo from "@/components/page/page-logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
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
import { cn } from "@/lib/cn";
import type { PageSummary } from "@/types/page";
import type { BoardController } from "./controller";
import { freeCentre, revealPlaced } from "./media";

const MAX_RESULTS = 100;
export const PAGE_CARD_SIZE = { width: 280, height: 128 };

/** Live pages whose title holds the query (case-insensitive), A to Z. */
export function filterPages(
  pages: readonly PageSummary[],
  query: string,
  untitled: string,
): PageSummary[] {
  const needle = query.trim().toLowerCase();
  const live = pages.filter((page) => !page.archivedAt);
  const matched = needle
    ? live.filter((page) =>
        (page.title || untitled).toLowerCase().includes(needle),
      )
    : live;
  return [...matched]
    .sort((a, b) => (a.title || untitled).localeCompare(b.title || untitled))
    .slice(0, MAX_RESULTS);
}

/**
 * A new page card in free space near the middle of the view; selected once
 * placed.
 */
export function insertPageCard(c: BoardController, pageId: string): boolean {
  const centre = freeCentre(c, PAGE_CARD_SIZE);
  const card = c.newElement("page", {
    pageId,
    x: centre.x - PAGE_CARD_SIZE.width / 2,
    y: centre.y - PAGE_CARD_SIZE.height / 2,
    width: PAGE_CARD_SIZE.width,
    height: PAGE_CARD_SIZE.height,
  });
  if (!c.insert([card])) return false;
  revealPlaced(c, [card]);
  return true;
}

type PagePickerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  controller: BoardController;
  projectId: string;
};

/** Picks one of the project's pages and puts its card on the board. */
export function PagePickerDialog({
  open,
  onOpenChange,
  controller,
  projectId,
}: PagePickerDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const pages = useGetPages(projectId, { enabled: open });
  const untitled = t("pages:list.untitled");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const results = useMemo(
    () => filterPages(pages.data ?? [], deferred, untitled),
    [pages.data, deferred, untitled],
  );

  const pick = (pageId: string) => {
    if (insertPageCard(controller, pageId)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("whiteboardEditor:pages.pickerTitle")}</DialogTitle>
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
              placeholder={t("whiteboardEditor:pages.searchPlaceholder")}
              aria-label={t("whiteboardEditor:pages.searchPlaceholder")}
              onKeyDown={(event) => {
                if (event.key === "Enter" && results[0]) {
                  event.preventDefault();
                  pick(results[0].id);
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
              {t("whiteboardEditor:pages.loadFailed")}
            </p>
          ) : results.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground text-sm">
              {t("whiteboardEditor:pages.noResults")}
            </p>
          ) : (
            <ul
              className="flex max-h-80 flex-col gap-0.5 overflow-y-auto"
              aria-label={t("whiteboardEditor:pages.results")}
            >
              {results.map((page) => (
                <li key={page.id}>
                  <button
                    type="button"
                    onClick={() => pick(page.id)}
                    className={cn(
                      "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 motion-reduce:transition-none",
                    )}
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
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("whiteboardEditor:actions.cancel")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
