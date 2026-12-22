import { useState } from "react";
import { cn } from "@/lib/cn";
import { recordPictureUrl } from "@/lib/record-files/thumbnail";

type Picture = { fileId: string; source: "thumbnail" | "model" };

/**
 * An item's small picture on a line that names the item. Nothing at all
 * without one, or when it can't be loaded, so lines without pictures keep
 * their look.
 */
export function ItemThumb({
  workspaceId,
  picture,
  className,
}: {
  workspaceId: string;
  picture: Picture | null | undefined;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!picture || failed === picture.fileId) return null;
  return (
    <img
      src={recordPictureUrl(workspaceId, picture)}
      alt=""
      loading="lazy"
      data-slot="item-thumb"
      className={cn(
        "size-9 shrink-0 rounded-md border border-border/60 bg-muted/40 object-contain",
        className,
      )}
      onError={() => setFailed(picture.fileId)}
    />
  );
}
