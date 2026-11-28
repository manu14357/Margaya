import { FolderHeart } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { PageCollection } from "@/fetchers/page/page-collections";
import { useUpdatePageCollection } from "@/hooks/mutations/page/use-page-collection-mutations";
import { usePageCollections } from "@/hooks/queries/page/use-page-collections";
import { isManuallyIncluded, withManualPage } from "@/lib/pages/collections";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";

/**
 * "Add to collection" on a page: the reader's collections with a check for
 * those holding the page by hand. Collections are personal, so anyone who
 * can read the page may use it.
 */
export default function PageCollectionsButton({
  workspaceId,
  pageId,
}: {
  workspaceId: string;
  pageId: string;
}) {
  const { t } = useTranslation();
  const { data: collections } = usePageCollections(workspaceId);
  const update = useUpdatePageCollection();
  if (!collections?.length) return null;

  const toggle = (collection: PageCollection, include: boolean) =>
    update.mutate(
      {
        collectionId: collection.id,
        json: withManualPage(collection, pageId, include),
      },
      {
        onError: (error) =>
          toast.error(
            pageErrorMessage(error) ?? t("pages:collections.saveError"),
          ),
      },
    );

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            className="h-6 gap-1 text-muted-foreground"
            aria-label={t("pages:collections.addToCollection")}
            title={t("pages:collections.addToCollection")}
          />
        }
      >
        <FolderHeart className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-1">
        <fieldset
          aria-label={t("pages:collections.addToCollection")}
          className="m-0 max-h-64 min-w-0 overflow-y-auto border-0 p-0"
        >
          <p className="px-2 pt-1.5 pb-1 font-semibold text-[11px] text-muted-foreground">
            {t("pages:collections.addToCollection")}
          </p>
          {collections.map((collection) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control
            <label
              key={collection.id}
              className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent pointer-coarse:min-h-11"
            >
              <Checkbox
                checked={isManuallyIncluded(collection, pageId)}
                onCheckedChange={(checked) =>
                  toggle(collection, Boolean(checked))
                }
              />
              <span className="truncate">{collection.name}</span>
            </label>
          ))}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
